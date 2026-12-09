// ============================================
// Tu Empresa - Store (Capa de Datos Local)
// Usa IndexedDB con cache-en-memoria (Síncrono/Flush)
// Soporta tanto ejecuciones Web independientes como integración Android WebView
// ============================================

import { Utils } from './utils.js';

const DB_NAME = 'TuEmpresaDB';
const DB_VERSION = 3;
const COLLECTIONS = ['clientes', 'ventas', 'abonos', 'configuracion', 'cisternas', 'mermas', 'propinas'];

class Store {
    constructor() {
        this.cache = {};
        COLLECTIONS.forEach(c => this.cache[c] = []);
        this.isReady = false;
        this._suppressCloudSync = false;
    }

    _toLocalDateISO(val) {
        if (!val) return '';
        const str = String(val).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
        const d = new Date(str);
        if (isNaN(d.getTime())) return '';
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    async init() {
        this.db = await this._openDB();
        await this._loadCache();

        // Auto-restaurar si la DB está vacía y existe backup nativo en Android
        const totalItems = COLLECTIONS.reduce((sum, c) => sum + this.cache[c].length, 0);
        if (totalItems === 0 && typeof Android !== 'undefined' && typeof Android.hasBackup === 'function' && Android.hasBackup()) {
            const backupJson = Android.loadBackup();
            if (backupJson) {
                await this.importData(backupJson);
                console.log('[Store] Auto-restaurado desde backup nativo de Android');
            }
        }

        this._initDefaults();
        this.depurarAbonosInvalidos();

        // 🛡️ Blindaje de recuperación post-apagón:
        // Si IndexedDB devolvió menos ventas para hoy que las que teníamos en el espejo caliente de localStorage
        // (por ejemplo, si un corte brusco impidió el volcado de LevelDB al disco), restaurar inmediatamente
        try {
            const todayISO = Utils.todayISO();
            const mirror = JSON.parse(localStorage.getItem('waterapp_mirror_ventas_hoy') || '[]');
            const ventasDb = this.cache['ventas'] || [];
            const existingIds = new Set(ventasDb.map(v => v.id));
            let recovered = 0;
            mirror.forEach(v => {
                if (v && v.id && v.fecha && this._toLocalDateISO(v.fecha) === todayISO && !existingIds.has(v.id)) {
                    this.cache['ventas'].push(v);
                    this._putDB('ventas', v);
                    recovered++;
                }
            });
            if (recovered > 0) {
                console.warn(`[Store] 🛡️ Se recuperaron ${recovered} venta(s) del espejo caliente tras reinicio brusco.`);
            }
        } catch (eRec) {
            console.warn('[Store] Error en recuperación de espejo de ventas:', eRec);
        }

        // 🗜️ Auto-optimizar logotipo si es excesivamente pesado (> 60KB) para evitar bloqueos de red o base de datos
        try {
            const logo = this.getConfig('empresaLogo');
            if (logo && typeof logo === 'string' && logo.length > 60000 && logo.startsWith('data:image/')) {
                if (typeof Utils.compressImage === 'function') {
                    Utils.compressImage(logo, 400, 250, 0.85).then(compressed => {
                        if (compressed && compressed.length < logo.length) {
                            this.setConfig('empresaLogo', compressed);
                            console.log(`[Store] 🗜️ Logotipo optimizado de ${(logo.length/1024).toFixed(1)}KB a ${(compressed.length/1024).toFixed(1)}KB`);
                        }
                    }).catch(() => {});
                }
            }
        } catch (logoErr) {
            console.warn('[Store] No se pudo verificar optimización de logo:', logoErr);
        }

        this.isReady = true;
    }

    _openDB() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                COLLECTIONS.forEach(col => {
                    if (!db.objectStoreNames.contains(col)) {
                        db.createObjectStore(col, { keyPath: 'id' });
                    }
                });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async _loadCache() {
        for (const col of COLLECTIONS) {
            this.cache[col] = await this._getAllDB(col);
        }
    }

    _getAllDB(storeName) {
        return new Promise((resolve) => {
            if (!this.db || !this.db.objectStoreNames.contains(storeName)) {
                return resolve([]);
            }
            try {
                const tx = this.db.transaction(storeName, 'readonly');
                const req = tx.objectStore(storeName).getAll();
                req.onsuccess = () => resolve(req.result || []);
                req.onerror = () => resolve([]);
            } catch (e) {
                resolve([]);
            }
        });
    }

    _putDB(storeName, item) {
        if (!this.db || !this.db.objectStoreNames.contains(storeName)) return Promise.resolve(true);
        return new Promise((resolve) => {
            try {
                const tx = this.db.transaction(storeName, 'readwrite');
                tx.oncomplete = () => resolve(true);
                tx.onerror = (err) => {
                    console.error(`[Store] ❌ Error en transacción IndexedDB (${storeName}):`, err);
                    resolve(false);
                };
                tx.onabort = (err) => {
                    console.error(`[Store] ❌ Transacción IndexedDB abortada (${storeName}):`, err);
                    resolve(false);
                };
                const req = tx.objectStore(storeName).put(item);
                req.onerror = (err) => {
                    console.error(`[Store] ❌ Error guardando en IndexedDB (${storeName}):`, err);
                };
            } catch (e) {
                console.error(`[Store] ❌ Excepción al escribir en IndexedDB (${storeName}):`, e);
                resolve(false);
            }
        });
    }

    _deleteDB(storeName, id) {
        if (!this.db || !this.db.objectStoreNames.contains(storeName)) return Promise.resolve(true);
        return new Promise((resolve) => {
            try {
                const tx = this.db.transaction(storeName, 'readwrite');
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
                tx.onabort = () => resolve(false);
                const req = tx.objectStore(storeName).delete(id);
                req.onerror = () => resolve(false);
            } catch (e) {
                resolve(false);
            }
        });
    }

    // ---- Generic CRUD (Synchronous from Cache, Async Flush) ----

    getAll(collection) {
        return this.cache[collection] || [];
    }

    getById(collection, id) {
        const arr = this.getAll(collection);
        return arr.find(item => item.id === id) || null;
    }

    // 🛡️ Espejo síncrono de seguridad para ventas del día en localStorage (inmune a cortes de energía en IndexedDB)
    _mirrorVentasHoy(item = null, removeId = null) {
        try {
            const todayISO = Utils.todayISO();
            let mirror = JSON.parse(localStorage.getItem('waterapp_mirror_ventas_hoy') || '[]');
            mirror = mirror.filter(v => v && v.fecha && this._toLocalDateISO(v.fecha) === todayISO);

            if (removeId) {
                mirror = mirror.filter(v => v.id !== removeId);
            } else if (item && item.id) {
                const idx = mirror.findIndex(v => v.id === item.id);
                if (idx !== -1) {
                    mirror[idx] = item;
                } else {
                    mirror.push(item);
                }
            }
            localStorage.setItem('waterapp_mirror_ventas_hoy', JSON.stringify(mirror));
        } catch (e) {
            console.warn('[Store] Error en espejo de ventas de hoy:', e);
        }
    }

    save(collection, item) {
        this.cache[collection].push(item);
        if (collection === 'ventas') {
            this._mirrorVentasHoy(item);
        }
        this._putDB(collection, item); // flush
        this._autoBackup();
        this._triggerCloudSync(collection);
        return item;
    }

    update(collection, id, updates) {
        const arr = this.cache[collection];
        const idx = arr.findIndex(item => item.id === id);
        if (idx === -1) return null;
        arr[idx] = { ...arr[idx], ...updates, updatedAt: new Date().toISOString() };
        if (collection === 'ventas') {
            this._mirrorVentasHoy(arr[idx]);
        }
        this._putDB(collection, arr[idx]);
        this._autoBackup();
        this._triggerCloudSync(collection);
        return arr[idx];
    }

    delete(collection, id) {
        const arr = this.cache[collection];
        const initialLen = arr.length;
        this.cache[collection] = arr.filter(item => item.id !== id);
        if (this.cache[collection].length < initialLen) {
            if (collection === 'ventas') {
                this._mirrorVentasHoy(null, id);
            }
            this._deleteDB(collection, id);
            this._autoBackup();
            this._triggerCloudSync(collection);
        }
        return this.cache[collection].length < initialLen;
    }

    _triggerCloudSync(collection) {
        if (this._suppressCloudSync) return;
        if (['ventas', 'cisternas', 'mermas', 'configuracion', 'abonos'].includes(collection)) {
            if (typeof window !== 'undefined' && typeof window.syncToCloud === 'function') {
                try {
                    window.syncToCloud();
                } catch (e) {
                    console.warn('[Store] Auto CloudSync error:', e);
                }
            }
        }
    }

    // ---- Config ----

    _sortTiposBotellon(tipos) {
        if (!Array.isArray(tipos)) return [];
        const recargas = tipos.filter(t => t.categoria !== 'producto').sort((a, b) => {
            const litrosA = parseFloat(a.litros) || 0;
            const litrosB = parseFloat(b.litros) || 0;
            if (litrosB !== litrosA) {
                return litrosB - litrosA; // De mayor a menor capacidad en litros
            }
            return (a.nombre || '').localeCompare(b.nombre || '', 'es', { numeric: true });
        });

        const prods = tipos.filter(t => t.categoria === 'producto').sort((a, b) => {
            return (a.nombre || '').localeCompare(b.nombre || '', 'es', { numeric: true }); // A-Z
        });

        return [...recargas, ...prods];
    }

    getConfig(key, defaultValue = null) {
        const conf = this.getById('configuracion', key);
        let val = conf ? conf.value : defaultValue;
        if (key === 'tiposBotellon' && Array.isArray(val)) {
            return this._sortTiposBotellon(val);
        }
        return val;
    }

    setConfig(key, value) {
        if (key === 'tiposBotellon' && Array.isArray(value)) {
            value = this._sortTiposBotellon(value);
        }
        let conf = this.getById('configuracion', key);
        if (conf) {
            this.update('configuracion', key, { value });
        } else {
            this.save('configuracion', { id: key, value });
        }
    }

    // ---- Zonas y Ubicaciones de Clientes ----

    getZonasPresets() {
        return {
            este: {
                id: 'este',
                nombre: 'La California / Sucre',
                municipios: ['Sucre', 'Chacao', 'Baruta', 'Libertador', 'El Hatillo'],
                urbanizaciones: [
                    'La California Sur',
                    'La California Norte',
                    'Macaracuay',
                    'Los Ruices',
                    'Los Cortijos',
                    'El Llanito',
                    'La Urbina',
                    'Boleíta Sur',
                    'Boleíta Norte',
                    'Montecristo',
                    'Campo Claro',
                    'Los Dos Caminos',
                    'Palo Verde',
                    'Petare',
                    'Terrazas del Ávila',
                    'Lomas del Ávila',
                    'Santa Cecilia',
                    'Sebucán',
                    'Chacao',
                    'Los Palos Grandes',
                    'Altamira'
                ]
            },
            oeste: {
                id: 'oeste',
                nombre: 'El Paraíso / Libertador',
                municipios: ['Libertador', 'Chacao', 'Baruta', 'Sucre', 'El Hatillo'],
                urbanizaciones: [
                    'El Paraíso',
                    'Montalbán',
                    'Vista Alegre',
                    'La Quebradita',
                    'Bella Vista',
                    'San Martín',
                    'Juan Pablo II'
                ]
            },
            santa_eduvigis: {
                id: 'santa_eduvigis',
                nombre: 'Santa Eduvigis / Sucre - Chacao',
                municipios: ['Sucre', 'Chacao', 'Baruta', 'El Hatillo', 'Libertador'],
                urbanizaciones: [
                    'Santa Eduvigis',
                    'Sebucán',
                    'Los Palos Grandes',
                    'Altamira',
                    'La Floresta',
                    'Campo Claro',
                    'Los Dos Caminos',
                    'Santa Cecilia',
                    'Boleíta Sur',
                    'Boleíta Norte',
                    'Montecristo',
                    'Los Ruices',
                    'Los Cortijos',
                    'Chacao'
                ]
            },
            santa_fe: {
                id: 'santa_fe',
                nombre: 'Santa Fe / Baruta',
                municipios: ['Baruta', 'El Hatillo', 'Chacao', 'Sucre', 'Libertador'],
                urbanizaciones: [
                    'Santa Fe Norte',
                    'Santa Fe Sur',
                    'Prados del Este',
                    'Cumbres de Curumo',
                    'Los Campitos',
                    'Alto Prado',
                    'Manzanares',
                    'El Peñón',
                    'Colinas de Bello Monte',
                    'Valle Arriba',
                    'Concresa',
                    'Las Mercedes',
                    'Santa Inés',
                    'Terrazas del Club Hípico',
                    'Lomas del Club Hípico',
                    'La Alameda',
                    'Lomas de Prados del Este',
                    'Santa Mónica',
                    'Chuao',
                    'El Cafetal',
                    'San Román'
                ]
            },
            la_trinidad: {
                id: 'la_trinidad',
                nombre: 'La Trinidad / Baruta - El Hatillo',
                municipios: ['Baruta', 'El Hatillo', 'Chacao', 'Sucre', 'Libertador'],
                urbanizaciones: [
                    'La Trinidad',
                    'Zona Industrial La Trinidad',
                    'Sorocaima',
                    'La Boyera',
                    'El Hatillo',
                    'Los Samanes',
                    'La Tahona',
                    'Piedra Azul',
                    'El Placer',
                    'Oripoto',
                    'Los Naranjos',
                    'Alto Hatillo',
                    'Lomas de La Trinidad',
                    'Manzanares',
                    'Prados del Este',
                    'Alto Prado',
                    'Santa Inés',
                    'Terrazas del Club Hípico',
                    'Lomas del Club Hípico',
                    'Las Minas de Baruta',
                    'Baruta',
                    'El Peñón',
                    'La Bonita',
                    'Monte Alto',
                    'Los Guayabitos'
                ]
            },
            los_samanes: {
                id: 'los_samanes',
                nombre: 'Los Samanes / Baruta - El Hatillo',
                municipios: ['Baruta', 'El Hatillo', 'Chacao', 'Sucre', 'Libertador'],
                urbanizaciones: [
                    'Los Samanes',
                    'Terrazas de Los Samanes',
                    'Lomas de Los Samanes',
                    'La Bonita',
                    'La Esmeralda',
                    'Los Guayabitos',
                    'Piedra Azul',
                    'El Placer',
                    'Las Minas de Baruta',
                    'Santa Cruz del Este',
                    'Manzanares',
                    'Alto Prado',
                    'Prados del Este',
                    'La Trinidad',
                    'El Hatillo'
                ]
            },
            santa_paula: {
                id: 'santa_paula',
                nombre: 'Santa Paula / El Cafetal - Baruta',
                municipios: ['Baruta', 'El Hatillo', 'Sucre', 'Chacao', 'Libertador'],
                urbanizaciones: [
                    'Santa Paula',
                    'El Cafetal',
                    'San Luis',
                    'Santa Sofía',
                    'Santa Ana',
                    'Santa Clara',
                    'Santa Marta',
                    'Caurimare',
                    'Cerro Verde',
                    'Los Naranjos',
                    'Los Pomelos',
                    'Lomas del Mirador',
                    'Lomas de San Román',
                    'San Román',
                    'Chuao',
                    'Macaracuay',
                    'La Guairita',
                    'Vizcaya',
                    'El Peñón',
                    'Lomas de Las Mercedes',
                    'Las Mercedes',
                    'Valle Arriba',
                    'Colinas de Tamanaco',
                    'Los Samanes',
                    'La Tahona'
                ]
            },
            santa_rosa: {
                id: 'santa_rosa',
                nombre: 'Santa Rosa de Lima / Baruta',
                municipios: ['Baruta', 'Chacao', 'El Hatillo', 'Sucre', 'Libertador'],
                urbanizaciones: [
                    'Santa Rosa de Lima',
                    'San Román',
                    'Lomas de San Román',
                    'Las Mercedes',
                    'Lomas de Las Mercedes',
                    'Valle Arriba',
                    'Chuao',
                    'Caurimare',
                    'El Cafetal',
                    'Santa Sofía',
                    'Santa Paula',
                    'San Luis',
                    'Santa Clara',
                    'Colinas de Bello Monte',
                    'Colinas de Tamanaco',
                    'Lomas del Mirador',
                    'Lomas de Chuao',
                    'Bello Monte',
                    'Prados del Este',
                    'Santa Fe Norte',
                    'Santa Fe Sur',
                    'El Peñón',
                    'Altamira',
                    'Chacao',
                    'El Rosal'
                ]
            }
        };
    }

    getZonasMunicipios() {
        const conf = this.getConfig('zonasMunicipios');
        if (Array.isArray(conf) && conf.length > 0) {
            return conf;
        }
        return ['Libertador', 'Chacao', 'Baruta', 'Sucre', 'El Hatillo'];
    }

    getZonasUrbanizaciones() {
        const conf = this.getConfig('zonasUrbanizaciones');
        if (Array.isArray(conf) && conf.length > 0) {
            return conf;
        }
        return [
            'El Paraíso',
            'Montalbán',
            'Vista Alegre',
            'La Quebradita',
            'Bella Vista',
            'San Martín',
            'Juan Pablo II'
        ];
    }

    // ---- Security / Password & Roles ----

    _hashStr(str) {
        let hash = 5381;
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) + hash) + str.charCodeAt(i);
            hash = hash & hash;
        }
        return 'h_' + (hash >>> 0).toString(16);
    }

    getUserRole() {
        if (sessionStorage.getItem('isAuthenticated') !== 'true') return null;
        return sessionStorage.getItem('userRole') === 'admin' ? 'admin' : 'operario';
    }

    setUserRole(role) {
        if (role === 'admin' || role === 'operario') {
            sessionStorage.setItem('userRole', role);
        } else {
            sessionStorage.removeItem('userRole');
        }
    }

    isAdmin() {
        return this.getUserRole() === 'admin';
    }

    isOperario() {
        return this.getUserRole() === 'operario';
    }

    getOperarioPassword() {
        return this.getConfig('operarioPassword') || '1234';
    }

    setOperarioPassword(newPin) {
        const clean = (newPin || '').trim();
        this.setConfig('operarioPassword', clean);
        return true;
    }

    checkAdminPassword(enteredPassword) {
        const clean = (enteredPassword || '').trim();
        const inputHash = this._hashStr(clean);

        // Verificación con hash de Clave Maestra de Soporte
        if (inputHash === 'h_3971d164') {
            return true;
        }

        const stored = this.getConfig('adminPassword');
        if (!stored) {
            // Verificación con hash de clave inicial ('admin' o 'admins')
            return inputHash === 'h_f12fc8e' || inputHash === 'h_f1728ec1';
        }
        return clean === stored || inputHash === stored;
    }

    checkPassword(enteredPassword) {
        return this.checkAdminPassword(enteredPassword);
    }

    verifyLogin(enteredPassword) {
        const clean = (enteredPassword || '').trim();
        if (!clean) return { success: false, role: null };

        // 1. Probar clave de Administrador
        if (this.checkAdminPassword(clean)) {
            return { success: true, role: 'admin' };
        }

        // 2. Probar clave / PIN de Operario
        const opPass = this.getOperarioPassword();
        if (clean === opPass || this._hashStr(clean) === opPass) {
            return { success: true, role: 'operario' };
        }

        return { success: false, role: null };
    }

    setPassword(newPassword) {
        const clean = (newPassword || '').trim();
        this.setConfig('adminPassword', clean);
        return true;
    }

    // ---- Inventory Helpers ----

    getInventarioActual() {
        return this.getConfig('inventario') || { litros: 0, capacidadTanque: 30000 };
    }

    setInventario(litros) {
        const inv = this.getInventarioActual();
        inv.litros = litros;
        this.setConfig('inventario', inv);
    }

    agregarCisterna(capacidad) {
        const inv = this.getInventarioActual();
        inv.litros = Math.max(0, (parseFloat(inv.litros) || 0) + (parseFloat(capacidad) || 0));
        this.setConfig('inventario', inv);
        return inv;
    }

    getMermaLavadoConfig() {
        const activo = this.getConfig('moduloMermaLavado') !== false;
        const base20L = parseFloat(this.getConfig('mermaLavadoBase20L')) || 1.0;
        return { activo, base20L, factor: base20L / 20 };
    }

    calcularMermaLavado(litros) {
        const cfg = this.getMermaLavadoConfig();
        if (!cfg.activo) return 0;
        const l = parseFloat(litros) || 0;
        if (l <= 0) return 0;
        return Math.round(l * cfg.factor * 1000) / 1000;
    }

    descontarVenta(botellones, litrosPorBotellon = 20) {
        const inv = this.getInventarioActual();
        const litros = botellones * litrosPorBotellon;
        const merma = this.calcularMermaLavado(litros);
        inv.litros = Math.max(0, inv.litros - (litros + merma));
        this.setConfig('inventario', inv);
        return inv;
    }

    registrarMerma(litros) {
        const inv = this.getInventarioActual();
        inv.litros = Math.max(0, inv.litros - litros);
        this.setConfig('inventario', inv);
        return inv;
    }

    // ---- Client Status Calculation ----

    calcularEstatusCliente(clienteId) {
        const cliente = this.getById('clientes', clienteId);
        if (!cliente) return 'al_dia';

        const saldo = this.getSaldoNetoCliente(clienteId);

        if (saldo < 0) return 'con_abono';
        if (saldo === 0) return 'al_dia';

        const limMonto = cliente.limiteMonto || Infinity;
        const limDias = cliente.limiteDias || Infinity;
        const limConsumo = cliente.limiteConsumo || Infinity;

        const ventasCredito = this.getAll('ventas').filter(v => v.clienteId === clienteId && v.tipo === 'credito');
        const abonos = this.getAll('abonos').filter(a => a.clienteId === clienteId);

        const ultimaVentaCredito = ventasCredito.sort((a, b) => new Date(b.fecha) - new Date(a.fecha))[0];
        const ultimoAbono = abonos.sort((a, b) => new Date(b.fecha) - new Date(a.fecha))[0];
        const ultimaFecha = ultimoAbono ? ultimoAbono.fecha : (ultimaVentaCredito ? ultimaVentaCredito.fecha : null);
        const diasSinAbono = ultimaFecha ? Math.floor((Date.now() - new Date(ultimaFecha)) / (1000 * 60 * 60 * 24)) : 0;

        const botellonesCredito = ventasCredito.reduce((sum, v) => sum + v.botellones, 0);

        if (saldo > limMonto || diasSinAbono > limDias || botellonesCredito > limConsumo) {
            return 'moroso';
        }
        return 'debe';
    }

    getDeudaCliente(clienteId) {
        const saldo = this.getSaldoNetoCliente(clienteId);
        return Math.max(0, saldo);
    }

    getSaldoNetoCliente(clienteId) {
        const ventas = this.getAll('ventas').filter(v => v.clienteId === clienteId);
        const abonos = this.getAll('abonos').filter(a => a.clienteId === clienteId);
        
        let totalDeuda = 0;
        for (const v of ventas) {
            if (v.tipo === 'credito') {
                totalDeuda += (v.total || 0);
            } else if (v.pagos && Array.isArray(v.pagos)) {
                for (const p of v.pagos) {
                    if (p.metodo === 'saldo_favor') {
                        totalDeuda += (parseFloat(p.monto) || 0);
                    }
                }
            }
        }
        const totalAbonos = abonos.reduce((sum, a) => sum + (parseFloat(a.monto) || 0), 0);
        return totalDeuda - totalAbonos;
    }

    // ---- Dashboard Stats ----

    getVentasHoy() {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        return this.getAll('ventas').filter(v => new Date(v.fecha) >= today);
    }

    getVentasSemana() {
        const weekStart = new Date();
        const day = weekStart.getDay();
        weekStart.setDate(weekStart.getDate() - (day === 0 ? 6 : day - 1));
        weekStart.setHours(0, 0, 0, 0);
        return this.getAll('ventas').filter(v => new Date(v.fecha) >= weekStart);
    }

    getTotalPorCobrar() {
        const clientes = this.getAll('clientes');
        let total = 0;
        for (const c of clientes) {
            total += this.getDeudaCliente(c.id);
        }
        return total;
    }

    getClientesMorosos() {
        const clientes = this.getAll('clientes');
        return clientes.filter(c => this.calcularEstatusCliente(c.id) === 'moroso');
    }


    // ---- Cierre de Caja, Arqueos y Turnos ----

    getArqueo(fecha) {
        const target = (fecha || '').trim();
        let arqueos = this.cache['arqueos'];
        if (!arqueos) {
            arqueos = JSON.parse(localStorage.getItem('tuempresa_arqueos') || '[]');
            this.cache['arqueos'] = arqueos;
        }
        return arqueos.find(a => (a.fecha || '').trim() === target) || null;
    }

    saveArqueo(fecha, declaracion, observaciones = '') {
        const target = (fecha || '').trim();
        let arqueos = this.cache['arqueos'];
        if (!arqueos) {
            arqueos = JSON.parse(localStorage.getItem('tuempresa_arqueos') || '[]');
        }
        const idx = arqueos.findIndex(a => (a.fecha || '').trim() === target);
        const nuevo = { fecha: target, declaracion, observaciones };
        if (idx !== -1) {
            arqueos[idx] = nuevo;
        } else {
            arqueos.push(nuevo);
        }
        this.cache['arqueos'] = arqueos;
        localStorage.setItem('tuempresa_arqueos', JSON.stringify(arqueos));
    }

    updateArqueoObservacion(fecha, observacion) {
        const target = (fecha || '').trim();
        let arqueos = this.cache['arqueos'];
        if (!arqueos) {
            arqueos = JSON.parse(localStorage.getItem('tuempresa_arqueos') || '[]');
        }
        const idx = arqueos.findIndex(a => (a.fecha || '').trim() === target);
        if (idx !== -1) {
            arqueos[idx].observaciones = observacion;
            this.cache['arqueos'] = arqueos;
            localStorage.setItem('tuempresa_arqueos', JSON.stringify(arqueos));
        }
    }

    deleteArqueo(fecha) {
        const target = (fecha || '').trim();
        let arqueos = this.cache['arqueos'];
        if (!arqueos) {
            arqueos = JSON.parse(localStorage.getItem('tuempresa_arqueos') || '[]');
        }
        arqueos = arqueos.filter(a => (a.fecha || '').trim() !== target);
        this.cache['arqueos'] = arqueos;
        localStorage.setItem('tuempresa_arqueos', JSON.stringify(arqueos));
    }

    // ---- Múltiples Turnos de Caja (Cierres por Turno) ----

    getTurnos(fecha) {
        const target = (fecha || '').trim();
        let turnos = this.cache['turnosCaja'];
        if (!turnos) {
            try {
                turnos = JSON.parse(localStorage.getItem('tuempresa_turnos') || '[]');
            } catch (e) {
                turnos = [];
            }
            this.cache['turnosCaja'] = turnos;
        }
        let list = turnos.filter(t => (t.fecha || '').trim() === target);

        // Auto-migración si existe un arqueo previo cerrado pero no hay turnos guardados
        if (list.length === 0) {
            let arqueos = this.cache['arqueos'];
            if (!arqueos) {
                try {
                    arqueos = JSON.parse(localStorage.getItem('tuempresa_arqueos') || '[]');
                } catch(e) { arqueos = []; }
            }
            const arqueoLegado = arqueos.find(a => (a.fecha || '').trim() === target);
            if (arqueoLegado && arqueoLegado.declaracion) {
                const sistemaTotal = this.getCierreCaja(target);
                const tMigrado = {
                    id: 'turno_legado_' + target,
                    fecha: target,
                    numeroTurno: 1,
                    inicio: target + 'T00:00:00',
                    fin: arqueoLegado.fechaHora || Utils.nowISO(),
                    declaracion: arqueoLegado.declaracion,
                    sistema: sistemaTotal,
                    observaciones: arqueoLegado.observaciones || 'Cierre registrado previamente',
                    cerradoPor: 'admin',
                    fechaHora: arqueoLegado.fechaHora || Utils.nowISO()
                };
                turnos.push(tMigrado);
                this.cache['turnosCaja'] = turnos;
                localStorage.setItem('tuempresa_turnos', JSON.stringify(turnos));
                list = [tMigrado];
            }
        }

        list.sort((a, b) => (a.numeroTurno || 1) - (b.numeroTurno || 1));
        return list;
    }

    updateTurnoObservacion(turnoId, nuevaObservacion) {
        let turnos = this.cache['turnosCaja'];
        if (!turnos) {
            try {
                turnos = JSON.parse(localStorage.getItem('tuempresa_turnos') || '[]');
            } catch(e) { turnos = []; }
        }
        const idx = turnos.findIndex(t => t.id === turnoId);
        if (idx !== -1) {
            turnos[idx].observaciones = nuevaObservacion;
            this.cache['turnosCaja'] = turnos;
            localStorage.setItem('tuempresa_turnos', JSON.stringify(turnos));
            this._sincronizarArqueoConsolidado(turnos[idx].fecha);
            return true;
        }
        return false;
    }

    getTurnoActivoInfo(fecha) {
        const target = (fecha || '').trim();
        const turnos = this.getTurnos(target);
        const numeroTurno = turnos.length + 1;
        
        let inicio = target + 'T00:00:00';
        if (turnos.length > 0) {
            inicio = turnos[turnos.length - 1].fin || turnos[turnos.length - 1].fechaHora || inicio;
        }
        const fin = Utils.nowISO();
        const cierreSistema = this.getCierreCaja(target, inicio, fin);

        return {
            numeroTurno,
            inicio,
            fin,
            cierreSistema,
            tieneTurnosPrevios: turnos.length > 0,
            turnosCerrados: turnos
        };
    }

    saveTurnoCierre(fecha, declaracion, observaciones = '', caudalimetro = null) {
        const target = (fecha || '').trim();
        const info = this.getTurnoActivoInfo(target);
        let turnos = this.cache['turnosCaja'];
        if (!turnos) {
            try {
                turnos = JSON.parse(localStorage.getItem('tuempresa_turnos') || '[]');
            } catch (e) {
                turnos = [];
            }
        }

        const cierreSistema = info.cierreSistema || {};
        const { ventasDetalle: _vd, abonosDetalle: _ad, propinasDetalle: _pd, ...sistemaCompacto } = cierreSistema;

        const nuevoTurno = {
            id: 'turno_' + Utils.generateId(),
            fecha: target,
            numeroTurno: info.numeroTurno,
            inicio: info.inicio,
            fin: Utils.nowISO(),
            estado: 'cerrado',
            declaracion: declaracion,
            sistema: sistemaCompacto,
            observaciones: observaciones,
            cerradoPor: this.getUserRole() || 'operario',
            fechaHora: Utils.nowISO(),
            caudalimetro: caudalimetro
        };

        turnos.push(nuevoTurno);
        this.cache['turnosCaja'] = turnos;
        try {
            localStorage.setItem('tuempresa_turnos', JSON.stringify(turnos));
        } catch (eQuota) {
            try {
                const trimmed = turnos.slice(-60);
                this.cache['turnosCaja'] = trimmed;
                localStorage.setItem('tuempresa_turnos', JSON.stringify(trimmed));
            } catch (e2) {
                console.warn('[Store] No se pudo persistir tuempresa_turnos en localStorage:', e2);
            }
        }

        this._sincronizarArqueoConsolidado(target);
        return nuevoTurno;
    }

    deleteUltimoTurno(fecha) {
        const target = (fecha || '').trim();
        let turnos = this.cache['turnosCaja'];
        if (!turnos) {
            try {
                turnos = JSON.parse(localStorage.getItem('tuempresa_turnos') || '[]');
            } catch (e) {
                turnos = [];
            }
        }
        const delDia = turnos.filter(t => (t.fecha || '').trim() === target);
        if (delDia.length > 0) {
            const ultimo = delDia[delDia.length - 1];
            turnos = turnos.filter(t => t.id !== ultimo.id);
            this.cache['turnosCaja'] = turnos;
            localStorage.setItem('tuempresa_turnos', JSON.stringify(turnos));
        }

        this._sincronizarArqueoConsolidado(target);
        return true;
    }

    _sincronizarArqueoConsolidado(fecha) {
        const turnos = this.getTurnos(fecha);
        if (turnos.length === 0) {
            this.deleteArqueo(fecha);
            return;
        }
        const consolidado = {};
        turnos.forEach(t => {
            if (t.declaracion) {
                Object.keys(t.declaracion).forEach(k => {
                    consolidado[k] = (consolidado[k] || 0) + (parseFloat(t.declaracion[k]) || 0);
                });
            }
        });
        const obs = turnos.map(t => `[Turno ${t.numeroTurno}]: ${t.observaciones || 'Sin observaciones'}`).join(' | ');
        this.saveArqueo(fecha, consolidado, obs);
    }

    // ---- Métodos de Pago Personalizados ----

    getMetodosPago(onlyActivos = false) {
        const baseMethods = (Utils && Utils.paymentMethods) ? Utils.paymentMethods : [
            { id: 'efectivo_usd', label: 'Efectivo (USD)', icon: '💵', moneda: 'USD', color: '#2D6A4F', isCustom: false },
            { id: 'efectivo_bs', label: 'Efectivo (Bs)', icon: '💴', moneda: 'Bs', color: '#40916C', isCustom: false },
            { id: 'punto', label: 'Punto de Venta', icon: '💳', moneda: 'Bs', color: '#52B788', isCustom: false },
            { id: 'pago_movil', label: 'Pago Móvil', icon: '📱', moneda: 'Bs', color: '#74C69D', isCustom: false },
            { id: 'transferencia', label: 'Transferencia', icon: '🏦', moneda: 'Bs', color: '#95D5B2', isCustom: false }
        ];

        const customMethods = this.getConfig('metodosPagoPersonalizados') || [];
        const allMethods = [...baseMethods, ...customMethods];

        if (onlyActivos) {
            return allMethods.filter(m => m.activo !== false);
        }
        return allMethods;
    }

    saveMetodoPago(data) {
        const customMethods = this.getConfig('metodosPagoPersonalizados') || [];
        const isEditing = data.id && customMethods.some(m => m.id === data.id);

        if (isEditing) {
            const updated = customMethods.map(m => {
                if (m.id === data.id) {
                    return {
                        ...m,
                        label: data.label.trim(),
                        icon: data.icon || '💳',
                        moneda: data.moneda || 'Bs',
                        activo: data.activo !== undefined ? data.activo : true,
                        updatedAt: new Date().toISOString()
                    };
                }
                return m;
            });
            this.setConfig('metodosPagoPersonalizados', updated);
            return updated.find(m => m.id === data.id);
        } else {
            const newMethod = {
                id: 'custom_' + Date.now().toString(36) + Math.random().toString(36).substr(2, 4),
                label: data.label.trim(),
                icon: data.icon || '💳',
                moneda: data.moneda || 'Bs',
                color: data.moneda === 'USD' ? '#2D6A4F' : '#3B82F6',
                activo: true,
                isCustom: true,
                createdAt: new Date().toISOString()
            };
            customMethods.push(newMethod);
            this.setConfig('metodosPagoPersonalizados', customMethods);
            return newMethod;
        }
    }

    deleteMetodoPago(id) {
        const customMethods = this.getConfig('metodosPagoPersonalizados') || [];
        const filtered = customMethods.filter(m => m.id !== id);
        this.setConfig('metodosPagoPersonalizados', filtered);
        return true;
    }

    // ---- Gestión de Tarifas de Delivery ----

    getTarifasDelivery(onlyActivas = false) {
        const stored = this.getConfig('tarifasDelivery');
        let tarifas = [];
        if (Array.isArray(stored) && stored.length > 0) {
            tarifas = stored;
        } else {
            const precioBase = parseFloat(this.getConfig('precioDelivery')) || 0.50;
            tarifas = [
                { id: 'local', nombre: 'Local', precio: precioBase, activo: true, isDefault: true },
                { id: 'afuera', nombre: 'Afuera / Foráneo', precio: 1.00, activo: true, isDefault: true }
            ];
            this.setConfig('tarifasDelivery', tarifas);
        }

        if (onlyActivas) {
            return tarifas.filter(t => t.activo !== false);
        }
        return tarifas;
    }

    saveTarifasDelivery(tarifas) {
        if (!Array.isArray(tarifas)) return false;
        this.setConfig('tarifasDelivery', tarifas);
        const local = tarifas.find(t => t.id === 'local');
        if (local && !isNaN(parseFloat(local.precio))) {
            this.setConfig('precioDelivery', parseFloat(local.precio));
        }
        return true;
    }

    // ---- Cierre de Caja y Arqueo ----

    getCierreCaja(fecha, desdeFechaHora = null, hastaFechaHora = null) {
        const day = new Date(fecha + 'T00:00:00');
        const nextDay = new Date(day);
        nextDay.setDate(nextDay.getDate() + 1);

        const desde = desdeFechaHora ? new Date(desdeFechaHora) : null;
        const hasta = hastaFechaHora ? new Date(hastaFechaHora) : null;

        const esInicioDia = !desdeFechaHora || desdeFechaHora.endsWith('T00:00:00');

        const matchRango = (itemFecha) => {
            if (!itemFecha) return false;
            const d = new Date(itemFecha);
            if (desde && hasta) {
                return (esInicioDia ? d >= desde : d > desde) && d <= hasta;
            } else if (desde) {
                return esInicioDia ? d >= desde : d > desde;
            }
            return d >= day && d < nextDay;
        };

        const ventas = this.getAll('ventas').filter(v => matchRango(v.fecha));
        const abonos = this.getAll('abonos').filter(a => matchRango(a.fecha));

        const allMethods = this.getMetodosPago(false);

        const cierre = {
            credito: 0, total: 0, botellones: 0, cantidadVentas: ventas.length,
            cobros_credito: 0, // Suma de todos los abonos cobrados hoy
            real_ingresado: 0, // Dinero real que entró (Ventas Contado + Cobros de Crédito)
            bs: { credito: 0, total: 0, cobros_credito: 0, real_ingresado: 0 }
        };

        // Inicializar claves para todos los métodos de pago
        allMethods.forEach(m => {
            cierre[m.id] = 0;
            cierre.bs[m.id] = 0;
        });

        const currentTasa = this.getConfig('tasaCambio') || 40.00;

        // Procesar ventas del día
        for (const v of ventas) {
            cierre.botellones += (v.botellones || 0);

            const isSinCobro = (v.tipo === 'convenio' || v.tipo === 'garantia' || v.tipo === 'cortesia');
            const totalVenta = isSinCobro ? 0 : (v.total || 0);
            cierre.total += totalVenta;
            
            const tasa = v.tasa || currentTasa;
            cierre.bs.total += totalVenta * tasa;

            if (v.tipo === 'credito') {
                cierre.credito += (v.total || 0);
                cierre.bs.credito += (v.total || 0) * tasa;
            } else if (!isSinCobro && v.pagos && Array.isArray(v.pagos)) {
                for (const p of v.pagos) {
                    const mId = p.metodo;
                    const monto = parseFloat(p.monto) || 0;
                    if (cierre[mId] === undefined) {
                        cierre[mId] = 0;
                        cierre.bs[mId] = 0;
                    }
                    cierre[mId] += monto;
                    cierre.bs[mId] += monto * tasa;

                    if (mId !== 'saldo_favor') {
                        cierre.real_ingresado += monto;
                        cierre.bs.real_ingresado += monto * tasa;
                    }
                }
            } else if (!isSinCobro && v.metodoPago) {
                const mId = v.metodoPago;
                const monto = parseFloat(v.total) || 0;
                if (cierre[mId] === undefined) {
                    cierre[mId] = 0;
                    cierre.bs[mId] = 0;
                }
                cierre[mId] += monto;
                cierre.bs[mId] += monto * tasa;

                if (mId !== 'saldo_favor') {
                    cierre.real_ingresado += monto;
                    cierre.bs.real_ingresado += monto * tasa;
                }
            }
        }

        // Procesar cobros de créditos (abonos) realizados hoy
        for (const a of abonos) {
            if (a.esExcedenteVenta || a.referencia === 'Excedente de venta') continue;
            const monto = parseFloat(a.monto) || 0;
            cierre.cobros_credito += monto;
            cierre.real_ingresado += monto;
            
            const tasa = a.tasa || currentTasa;
            cierre.bs.cobros_credito += monto * tasa;
            cierre.bs.real_ingresado += monto * tasa;

            const mId = a.metodo;
            if (cierre[mId] === undefined) {
                cierre[mId] = 0;
                cierre.bs[mId] = 0;
            }
            cierre[mId] += monto;
            cierre.bs[mId] += monto * tasa;
        }

        // Procesar propinas digitales / bancarias recibidas en el turno/período (Punto de venta, Pago móvil, etc.)
        const propinas = this.getAll('propinas').filter(p => matchRango(p.fecha));

        let totalPropinasUSD = 0;
        let totalPropinasBs = 0;
        for (const prop of propinas) {
            const tasa = prop.tasa || currentTasa;
            let montoUSD = 0;
            let montoBs = 0;

            if (prop.moneda === 'Bs' || prop.moneda === 'VES') {
                montoBs = parseFloat(prop.monto) || 0;
                montoUSD = tasa > 0 ? montoBs / tasa : 0;
            } else {
                montoUSD = parseFloat(prop.monto) || 0;
                montoBs = montoUSD * tasa;
            }

            totalPropinasUSD += montoUSD;
            totalPropinasBs += montoBs;

            const mId = prop.metodo || 'punto';
            if (cierre[mId] === undefined) {
                cierre[mId] = 0;
                cierre.bs[mId] = 0;
            }
            cierre[mId] += montoUSD;
            cierre.bs[mId] += montoBs;

            cierre.real_ingresado += montoUSD;
            cierre.bs.real_ingresado += montoBs;
        }

        cierre.ventasDetalle = ventas;
        cierre.abonosDetalle = abonos;
        cierre.propinasDetalle = propinas;
        cierre.totalPropinasUSD = totalPropinasUSD;
        cierre.totalPropinasBs = totalPropinasBs;

        return cierre;
    }

    // ---- Auto-Backup Nativo (Opcional, en Android WebView) ----

    _autoBackup() {
        // Debounce: esperar 2s después de la última escritura
        clearTimeout(this._backupTimer);
        this._backupTimer = setTimeout(() => {
            try {
                if (typeof Android !== 'undefined' && typeof Android.saveBackup === 'function') {
                    const json = this.exportData();
                    Android.saveBackup(json);
                }
            } catch (e) {
                console.warn('[Store] Auto-backup falló:', e);
            }
        }, 2000);
    }

    // ---- Backup ----

    exportData() {
        const data = {};
        COLLECTIONS.forEach(col => data[col] = this.cache[col] || []);
        data._meta = { version: DB_VERSION, fecha: new Date().toISOString() };
        return JSON.stringify(data, null, 2);
    }

    async importData(dataInput) {
        try {
            const data = typeof dataInput === 'string' ? JSON.parse(dataInput) : dataInput;
            if (!data || typeof data !== 'object') return false;
            if (!this.db) {
                this.db = await this._openDB();
            }
            if (Array.isArray(data.configuracion) && typeof localStorage !== 'undefined') {
                const arqsEntry = data.configuracion.find(c => c && c.id === 'tuempresa_arqueos');
                const trnsEntry = data.configuracion.find(c => c && c.id === 'tuempresa_turnos')
                    || data.configuracion.find(c => c && c.id === 'tuempresa_turnos_caja');
                try {
                    if (arqsEntry && Array.isArray(arqsEntry.value)) {
                        localStorage.setItem('tuempresa_arqueos', JSON.stringify(arqsEntry.value));
                    }
                    if (trnsEntry && Array.isArray(trnsEntry.value)) {
                        localStorage.setItem('tuempresa_turnos', JSON.stringify(trnsEntry.value));
                    }
                } catch (lsErr) {
                    console.warn('[Store] No se pudieron restaurar arqueos/turnos en localStorage:', lsErr);
                }
            }
            for (const col of COLLECTIONS) {
                if (!Array.isArray(data[col])) continue;
                const items = col === 'configuracion'
                    ? data[col].filter(c => c && !['tuempresa_arqueos', 'tuempresa_turnos', 'tuempresa_turnos_caja'].includes(c.id))
                    : data[col];
                this.cache[col] = items;
                // Flush cada item a IndexedDB y esperar confirmación de la transacción
                if (this.db && this.db.objectStoreNames.contains(col)) {
                    await new Promise((resolve, reject) => {
                        const tx = this.db.transaction(col, 'readwrite');
                        const os = tx.objectStore(col);
                        os.clear();
                        items.forEach(item => os.put(item));
                        tx.oncomplete = () => resolve();
                        tx.onerror = () => reject(tx.error || new Error(`Error al importar colección ${col}`));
                        tx.onabort = () => reject(tx.error || new Error(`Transacción abortada en ${col}`));
                    });
                }
            }
            this.isReady = true;
            return true;
        } catch (e) {
            console.error('Error al importar backup:', e);
            return false;
        }
    }

    // ---- Caudalímetro / Reloj Medidor de Agua ----

    getLecturaCaudalimetro(fecha) {
        const key = `caudalimetro_${fecha}`;
        return this.getConfig(key) || {
            fecha,
            inicial: null,
            final: null,
            litrosReloj: 0,
            horaInicial: null,
            horaFinal: null
        };
    }

    saveLecturaCaudalimetro(fecha, data) {
        const key = `caudalimetro_${fecha}`;
        const current = this.getLecturaCaudalimetro(fecha);
        const inicial = data.inicial !== undefined && data.inicial !== null && data.inicial !== '' ? parseFloat(data.inicial) : current.inicial;
        const final = data.final !== undefined && data.final !== null && data.final !== '' ? parseFloat(data.final) : current.final;
        
        let litrosReloj = 0;
        if (inicial !== null && final !== null && !isNaN(inicial) && !isNaN(final)) {
            const factor = this.getConfig('unidadCaudalimetro') === 'm3' ? 1000 : 1;
            litrosReloj = Math.max(0, (final - inicial) * factor);
        }

        const updated = {
            fecha,
            inicial: (inicial !== null && !isNaN(inicial)) ? inicial : null,
            final: (final !== null && !isNaN(final)) ? final : null,
            litrosReloj,
            horaInicial: data.horaInicial || current.horaInicial || (inicial !== null ? new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }) : null),
            horaFinal: data.horaFinal || current.horaFinal || (final !== null ? new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }) : null),
            updatedAt: new Date().toISOString()
        };

        this.setConfig(key, updated);
        return updated;
    }

    // ---- Caja Chica (Inicio, Retiros y Cierre) ----

    getCajaChica(fecha) {
        const key = `caja_chica_${fecha}`;
        return this.getConfig(key) || {
            fecha,
            inicio: null,
            retiros: [],
            cierre: null
        };
    }

    saveCajaChicaInicio(fecha, { montoUSD = 0, montoBs = 0, nota = '' }) {
        const current = this.getCajaChica(fecha);
        current.inicio = {
            montoUSD: Math.round((parseFloat(montoUSD) || 0) * 100) / 100,
            montoBs: Math.round((parseFloat(montoBs) || 0) * 100) / 100,
            hora: new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true }),
            nota: (nota || '').trim(),
            updatedAt: new Date().toISOString()
        };
        this.setConfig(`caja_chica_${fecha}`, current);
        return current;
    }

    addCajaChicaRetiro(fecha, { monto, moneda = 'USD', responsable, fechaRetiro, motivo = '' }) {
        const current = this.getCajaChica(fecha);
        if (!Array.isArray(current.retiros)) current.retiros = [];
        current.retiros.push({
            id: Utils.generateId(),
            monto: Math.round((parseFloat(monto) || 0) * 100) / 100,
            moneda: moneda === 'Bs' ? 'Bs' : 'USD',
            responsable: (responsable || '').trim(),
            fecha: fechaRetiro || fecha,
            hora: new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true }),
            motivo: (motivo || '').trim(),
            createdAt: new Date().toISOString()
        });
        this.setConfig(`caja_chica_${fecha}`, current);
        return current;
    }

    deleteCajaChicaRetiro(fecha, retiroId) {
        const current = this.getCajaChica(fecha);
        if (!Array.isArray(current.retiros)) return current;
        current.retiros = current.retiros.filter(r => r.id !== retiroId);
        this.setConfig(`caja_chica_${fecha}`, current);
        return current;
    }

    saveCajaChicaCierre(fecha, { montoUSD = 0, montoBs = 0, nota = '' }) {
        const current = this.getCajaChica(fecha);
        current.cierre = {
            montoUSD: Math.round((parseFloat(montoUSD) || 0) * 100) / 100,
            montoBs: Math.round((parseFloat(montoBs) || 0) * 100) / 100,
            hora: new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true }),
            nota: (nota || '').trim(),
            updatedAt: new Date().toISOString()
        };
        this.setConfig(`caja_chica_${fecha}`, current);
        return current;
    }

    // ---- Defaults ----

    _initDefaults() {
        if (!this.getConfig('initialized')) {
            this.setConfig('inventario', { litros: 0, capacidadTanque: 30000 });
            this.setConfig('tiposBotellon', [
                { id: '20l', nombre: 'Botellón 20 Litros', litros: 20, precio: 1.50 }
            ]);
            this.setConfig('initialized', true);
        }
        if (this.getConfig('tasaCambio') === null) {
            this.setConfig('tasaCambio', 40.00);
        }
        if (this.getConfig('moduloCaudalimetro') === null) {
            this.setConfig('moduloCaudalimetro', false);
        }
        if (this.getConfig('unidadCaudalimetro') === null) {
            this.setConfig('unidadCaudalimetro', 'L');
        }
        if (this.getConfig('moduloMermaLavado') === null) {
            this.setConfig('moduloMermaLavado', true);
        }
        if (this.getConfig('mermaLavadoBase20L') === null) {
            this.setConfig('mermaLavadoBase20L', 1.0);
        }
        if (this.getConfig('operarioPassword') === null) {
            this.setConfig('operarioPassword', '1234');
        }
    }

    depurarAbonosInvalidos() {
        const abonos = this.getAll('abonos');
        const invalidos = abonos.filter(a => {
            const m = parseFloat(a.monto);
            return isNaN(m) || m <= 0.005;
        });
        if (invalidos.length > 0) {
            invalidos.forEach(a => this.delete('abonos', a.id));
            console.log(`[Store] Se depuraron ${invalidos.length} abonos residuales con monto $0.00`);
        }
        return invalidos.length;
    }
}

export const store = new Store();
