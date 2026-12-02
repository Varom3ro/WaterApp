// ============================================
// Tu Empresa - Sistema de Licencia y Trial
// ============================================

import { Utils } from './utils.js';
import { getCloudBackup, restoreFromCloud } from './cloud-sync.js';

const SUPABASE_RPC_URL = 'https://nxfilgwpguqlrjlfnnwt.supabase.co/rest/v1/rpc';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im54ZmlsZ3dwZ3VxbHJqbGZubnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODgyMTU0NDQsImV4cCI6MjEwMzc5MTQ0NH0.ZSx3dudM_cmqJL5qkpOtfJBTSQhIdd4GShkZp2t3n_s';

export const Licencia = {
  async _callRpc(fnName, params, timeoutMs = 6000) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${SUPABASE_RPC_URL}/${fnName}`, {
        method: 'POST',
        headers: {
          'apikey': SUPABASE_KEY,
          'Authorization': `Bearer ${SUPABASE_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(params || {}),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      clearTimeout(timeoutId);
      throw e;
    }
  },

  // Identificador único persistente para este navegador / equipo
  getDeviceId() {
    let deviceId = localStorage.getItem('waterapp_device_uuid');
    if (!deviceId) {
      deviceId = 'dev_' + Utils.generateId() + '_' + Date.now().toString(36);
      localStorage.setItem('waterapp_device_uuid', deviceId);
    }
    return deviceId;
  },

  async validar() {
    const licenciaLocal = localStorage.getItem('licencia_usuario');
    
    // Si ya hay licencia local, verificar y actualizar en caliente
    if (licenciaLocal) {
      const user = JSON.parse(licenciaLocal);
      const localDeviceId = this.getDeviceId();
      
      // Intentar actualizar datos en caliente (días de licencia, catálogo y validación de hardware)
      const onlineOk = await this._revalidarOnline(user.email);
      if (!onlineOk) {
        // Si _revalidarOnline detectó bloqueo de dispositivo o expiración, verificar estado
        const checkLocal = localStorage.getItem('licencia_usuario');
        if (checkLocal) {
          const u = JSON.parse(checkLocal);
          if (u.device_id && u.device_id !== localDeviceId) return false;
          if (!u.activo || this._checkExpirado(u.fecha_registro, u.dias_prueba)) return false;
        }
      }
      
      const freshLocal = localStorage.getItem('licencia_usuario') || licenciaLocal;
      const freshUser = JSON.parse(freshLocal);

      // Verificación de seguridad local/offline de dispositivo
      if (freshUser.device_id && freshUser.device_id !== localDeviceId) {
        this.bloquearDispositivoNoAutorizado(freshUser);
        return false;
      }
      
      if (!freshUser.activo || this._checkExpirado(freshUser.fecha_registro, freshUser.dias_prueba)) {
        this.bloquearPantalla();
        return false;
      }
      return true;
    }
    
    // Si no hay licencia local, solicitar registro
    this.mostrarRegistro();
    return false;
  },

  async _revalidarOnline(email) {
    try {
      const localDeviceId = this.getDeviceId();
      const deviceInfo = `Browser: ${navigator.userAgent} | Platform: ${navigator.platform} | Vinculado: ${new Date().toISOString()}`;
      const rpcRes = await this._callRpc('rpc_pos_register_or_validate', {
        p_email: email,
        p_device_id: localDeviceId,
        p_device_info: deviceInfo
      }, 4000);

      if (!rpcRes) return false;

      if (rpcRes.ok === false && rpcRes.error === 'device_mismatch') {
        const blockedUser = rpcRes.user || { email, device_id: 'BOUND_OTHER' };
        localStorage.setItem('licencia_usuario', JSON.stringify(blockedUser));
        console.warn('[Licencia] 🛑 Dispositivo no autorizado:', localDeviceId);
        this.bloquearDispositivoNoAutorizado(blockedUser);
        return false;
      }

      if (rpcRes.ok && rpcRes.user) {
        const user = rpcRes.user;
        localStorage.setItem('licencia_usuario', JSON.stringify(user));
        this.aplicarCatalogoRemotoSiExiste();

        if (!user.activo || this._checkExpirado(user.fecha_registro, user.dias_prueba)) {
          this.bloquearPantalla();
          return false;
        }
        return true;
      }
      return false;
    } catch (e) {
      console.warn('[Licencia] Re-validación online falló (modo offline activo):', e);
      return false;
    }
  },

  _checkExpirado(fechaRegistroStr, diasPrueba) {
    const registro = new Date(fechaRegistroStr);
    const limite = new Date(registro.getTime() + (diasPrueba * 24 * 60 * 60 * 1000));
    return new Date() > limite;
  },

  async _validarOnlineSilencioso(email) {
    try {
      const rpcRes = await this._callRpc('rpc_pos_register_or_validate', {
        p_email: email,
        p_device_id: this.getDeviceId(),
        p_device_info: null
      }, 5000);
      if (!rpcRes) return;
      if (rpcRes.ok === false && rpcRes.error === 'device_mismatch') {
        const blockedUser = rpcRes.user || { email, device_id: 'BOUND_OTHER' };
        localStorage.setItem('licencia_usuario', JSON.stringify(blockedUser));
        this.bloquearDispositivoNoAutorizado(blockedUser);
        return;
      }
      if (rpcRes.ok && rpcRes.user) {
        const user = rpcRes.user;
        localStorage.setItem('licencia_usuario', JSON.stringify(user));
        this.aplicarCatalogoRemotoSiExiste();
        if (!user.activo || this._checkExpirado(user.fecha_registro, user.dias_prueba)) {
          this.bloquearPantalla();
        }
      }
    } catch (e) {
      console.warn('[Licencia] Re-validación online falló (modo offline activo):', e);
    }
  },

  async sincronizarCatalogoLocalHaciaNube(nuevoCatalogo) {
    const licenciaLocal = localStorage.getItem('licencia_usuario');
    if (!licenciaLocal) return;
    try {
      const user = JSON.parse(licenciaLocal);
      if (!user.email) return;

      localStorage.setItem('catalogo_remoto_aplicado', JSON.stringify(nuevoCatalogo));
      user.catalogo_inicial = nuevoCatalogo;
      localStorage.setItem('licencia_usuario', JSON.stringify(user));

      const res = await this._callRpc('rpc_pos_sync_catalogo', {
        p_email: user.email,
        p_device_id: this.getDeviceId(),
        p_catalogo: nuevoCatalogo
      });
      if (res && res.server_ts) {
        localStorage.setItem('ultimo_catalogo_remoto_ts', String(res.server_ts));
      }
      console.log('[Licencia] ✅ Catálogo local sincronizado con Supabase');
    } catch (e) {
      console.warn('[Licencia] Error al sincronizar catálogo local con Supabase:', e);
    }
  },

  aplicarCatalogoRemotoSiExiste(storeInstance = null, remoteCatalogoOverride = null, remoteCatalogoTs = 0) {
    const licenciaLocal = localStorage.getItem('licencia_usuario');
    if (!licenciaLocal) return false;
    let catalogoCambio = false;
    try {
      const user = JSON.parse(licenciaLocal);
      const s = storeInstance || (typeof store !== 'undefined' ? store : window.__app_store || null);
      const remoteCatalogo = Array.isArray(remoteCatalogoOverride) ? remoteCatalogoOverride : user.catalogo_inicial;

      // Inyección automática de Catálogo Remoto (Preservando Stock Físico Local de ítems existentes)
      if (Array.isArray(remoteCatalogo) && remoteCatalogo.length > 0) {
        const versionAplicada = localStorage.getItem('catalogo_remoto_aplicado');
        const localCatTs = parseInt(localStorage.getItem('ultimo_catalogo_remoto_ts') || '0') || 0;
        const hashActual = JSON.stringify(remoteCatalogo);
        const hayNuevaVersionPorTs = remoteCatalogoTs > 0 && remoteCatalogoTs > localCatTs;
        if (versionAplicada !== hashActual || hayNuevaVersionPorTs) {
          if (s) {
            const currentTipos = s.getConfig('tiposBotellon') || [];
            const stockById = {};
            const stockByName = {};
            currentTipos.forEach(it => {
              if (!it || it.stock === undefined || it.stock === null) return;
              const stockNum = parseInt(it.stock);
              if (isNaN(stockNum)) return;
              if (it.id !== undefined && it.id !== null && it.id !== '') {
                stockById[String(it.id)] = stockNum;
              }
              if (it.nombre) {
                stockByName[it.nombre.toLowerCase().trim()] = stockNum;
              }
            });

            const merged = remoteCatalogo.map(rem => {
              const byId = (rem.id !== undefined && rem.id !== null) ? stockById[String(rem.id)] : undefined;
              const byName = stockByName[(rem.nombre || '').toLowerCase().trim()];
              const localStock = byId !== undefined ? byId : byName;
              const esProducto = rem.categoria === 'producto';
              return {
                ...rem,
                // Si el producto ya existe localmente, preservar su stock real (incluso si es 0);
                // si es un producto nuevo recién creado en el visor, conservar el stock inicial remoto.
                stock: esProducto
                  ? ((localStock !== undefined && localStock !== null) ? localStock : (parseInt(rem.stock) || 0))
                  : 0
              };
            });

            const prevSuppress = s._suppressCloudSync;
            s._suppressCloudSync = true;
            try {
              s.setConfig('tiposBotellon', merged);
            } finally {
              s._suppressCloudSync = prevSuppress;
            }
            localStorage.setItem('catalogo_remoto_aplicado', hashActual);
            if (remoteCatalogoTs > 0) {
              localStorage.setItem('ultimo_catalogo_remoto_ts', String(remoteCatalogoTs));
            }
            user.catalogo_inicial = remoteCatalogo;
            localStorage.setItem('licencia_usuario', JSON.stringify(user));
            catalogoCambio = true;
            console.log('[Licencia] Catálogo remoto sincronizado preservando stock local de existentes');
          }
        }
      }

      // Inyección automática de Logotipo y Nombre Remoto
      if (user.logo_empresa && typeof user.logo_empresa === 'string') {
        const logoAplicado = localStorage.getItem('logo_remoto_aplicado');
        if (logoAplicado !== user.logo_empresa) {
          if (s) {
            s.setConfig('empresaLogo', user.logo_empresa);
            localStorage.setItem('logo_remoto_aplicado', user.logo_empresa);
            console.log('[Licencia] Logotipo remoto inyectado exitosamente');
          }
        }
      }

      if (user.nombre_empresa && typeof user.nombre_empresa === 'string') {
        const nombreAplicado = localStorage.getItem('nombre_remoto_aplicado');
        if (nombreAplicado !== user.nombre_empresa) {
          if (s) {
            s.setConfig('empresaNombre', user.nombre_empresa);
            localStorage.setItem('nombre_remoto_aplicado', user.nombre_empresa);
          }
        }
      }

      // Inyección automática de Configuración Remota de Delivery (repartidores y tarifas por zona)
      const configRemota = user.visor_actividad && user.visor_actividad.config_remota;
      if (configRemota && typeof configRemota === 'object') {
        const emailLower = (user.email || '').trim().toLowerCase();
        const prefixOk = !configRemota.targetPrefix || emailLower.startsWith(String(configRemota.targetPrefix).toLowerCase());
        if (prefixOk && s) {
          const storageKey = `config_remota_aplicada_${emailLower}`;
          const versionAplicada = localStorage.getItem(storageKey);
          const hashConfig = JSON.stringify(configRemota);
          const repsActuales = s.getConfig('repartidores');
          const faltaRepartidores = Array.isArray(configRemota.repartidores) &&
            configRemota.repartidores.length > 0 &&
            (!Array.isArray(repsActuales) || repsActuales.length === 0);

          if (versionAplicada !== hashConfig || faltaRepartidores) {
            if (Array.isArray(configRemota.repartidores)) {
              s.setConfig('repartidores', configRemota.repartidores);
            }
            if (Array.isArray(configRemota.tarifasDelivery) && configRemota.tarifasDelivery.length > 0) {
              if (typeof s.saveTarifasDelivery === 'function') {
                s.saveTarifasDelivery(configRemota.tarifasDelivery);
              } else {
                s.setConfig('tarifasDelivery', configRemota.tarifasDelivery);
                if (configRemota.precioDelivery !== undefined) {
                  s.setConfig('precioDelivery', configRemota.precioDelivery);
                }
              }
            } else if (configRemota.precioDelivery !== undefined) {
              s.setConfig('precioDelivery', configRemota.precioDelivery);
            }
            if (Array.isArray(configRemota.metodosPagoPersonalizados) && configRemota.metodosPagoPersonalizados.length > 0) {
              const currentCustom = s.getConfig('metodosPagoPersonalizados') || [];
              let updated = false;
              configRemota.metodosPagoPersonalizados.forEach(newItem => {
                if (!currentCustom.some(m => m.id === newItem.id || (m.label && newItem.label && m.label.toLowerCase() === newItem.label.toLowerCase()))) {
                  currentCustom.push(newItem);
                  updated = true;
                }
              });
              if (updated) {
                s.setConfig('metodosPagoPersonalizados', currentCustom);
                console.log('[Licencia] Métodos de pago personalizados remotos inyectados:', currentCustom);
              }
            }

            if (Array.isArray(configRemota.zonasMunicipios) && configRemota.zonasMunicipios.length > 0) {
              s.setConfig('zonasMunicipios', configRemota.zonasMunicipios);
            }
            if (Array.isArray(configRemota.zonasUrbanizaciones) && configRemota.zonasUrbanizaciones.length > 0) {
              s.setConfig('zonasUrbanizaciones', configRemota.zonasUrbanizaciones);
            }

            localStorage.setItem(storageKey, hashConfig);
            console.log('[Licencia] Configuración remota inyectada exitosamente para:', emailLower);
          }
        }
      }

      // Inyección automática de Ajustes Remotos del Supervisor (Tanque y Stock)
      const ajustesRemotos = user.visor_actividad && user.visor_actividad.ajustes_remotos;
      if (ajustesRemotos) {
        this.aplicarAjustesRemotosEnMemoria(ajustesRemotos, s);
      }
      if (catalogoCambio && !remoteCatalogoOverride && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('stock-remoto-actualizado'));
      }
    } catch (e) {
      console.warn('[Licencia] Error al aplicar catálogo/logo remoto:', e);
    }
    return catalogoCambio;
  },

  aplicarAjustesRemotosEnMemoria(ajustesRemotos, storeInstance = null, remoteCatalogo = null) {
    if (!ajustesRemotos || typeof ajustesRemotos !== 'object') return false;
    const s = storeInstance || (typeof store !== 'undefined' ? store : window.__app_store);
    if (!s) return false;

    const legacyTopTs = parseInt(ajustesRemotos.timestamp || '0') || 0;
    const legacyLocalTs = parseInt(localStorage.getItem('ultimo_ajuste_remoto_aplicado') || '0') || 0;

    let huboCambios = false;
    const prevSuppress = s._suppressCloudSync;
    s._suppressCloudSync = true;

    try {
      // 0. Sincronización en caliente de Catálogo (creación, edición o eliminación desde Supervisor)
      if (Array.isArray(remoteCatalogo) && remoteCatalogo.length > 0) {
        const catTs = parseInt(ajustesRemotos.catalogo_ts || '0') || 0;
        const catCambio = this.aplicarCatalogoRemotoSiExiste(s, remoteCatalogo, catTs);
        if (catCambio) {
          huboCambios = true;
        }
      }

      // 1. Tanque de agua (con timestamp independiente por sección)
      if (ajustesRemotos.tanque && typeof ajustesRemotos.tanque === 'object') {
        const tanqueTs = parseInt(ajustesRemotos.tanque.timestamp || '0') || legacyTopTs;
        const localTanqueTs = parseInt(localStorage.getItem('ultimo_ajuste_tanque_aplicado') || '0') || legacyLocalTs;
        if (tanqueTs > localTanqueTs) {
          const { litros, capacidadTanque } = ajustesRemotos.tanque;
          if (litros !== undefined && capacidadTanque !== undefined) {
            s.setConfig('inventario', { litros, capacidadTanque });
            localStorage.setItem('ultimo_ajuste_tanque_aplicado', String(tanqueTs));
            console.log('[Licencia] 💧 Ajuste remoto de tanque inyectado desde Visor Supervisor:', litros, capacidadTanque);
            huboCambios = true;
          }
        }
      }

      // 2. Stock físico de productos (cola atómica stock_ops + respaldo legado)
      const localStockTs = parseInt(localStorage.getItem('ultimo_ajuste_stock_aplicado') || '0') || legacyLocalTs;
      const stockOps = Array.isArray(ajustesRemotos.stock_ops) ? ajustesRemotos.stock_ops : [];
      if (stockOps.length > 0) {
        let appliedOpIds = [];
        try {
          appliedOpIds = JSON.parse(localStorage.getItem('applied_stock_op_ids') || '[]');
          if (!Array.isArray(appliedOpIds)) appliedOpIds = [];
        } catch (e) {
          appliedOpIds = [];
        }
        const appliedSet = new Set(appliedOpIds);
        const pendientes = stockOps
          .filter(op => op && op.op_id && (parseInt(op.timestamp || '0') || 0) > localStockTs && !appliedSet.has(op.op_id))
          .sort((a, b) => (parseInt(a.timestamp || '0') || 0) - (parseInt(b.timestamp || '0') || 0));

        if (pendientes.length > 0) {
          const currentTipos = s.getConfig('tiposBotellon') || [];
          let modificado = false;
          let maxProcessedTs = localStockTs;

          pendientes.forEach(op => {
            const opTs = parseInt(op.timestamp || '0') || 0;
            const normTarget = (op.nombre || '').toLowerCase().trim();
            const idx = currentTipos.findIndex(item =>
              item && item.categoria === 'producto' && (
                (op.id && String(item.id) === String(op.id)) ||
                (normTarget && (item.nombre || '').toLowerCase().trim() === normTarget)
              )
            );

            if (idx === -1) {
              // No marcar como aplicado si el producto aún no llegó al catálogo local
              return;
            }

            const stockActual = parseInt(currentTipos[idx].stock) || 0;
            let siguienteStock = stockActual;
            const cant = parseInt(op.cantidad) || 0;
            if (op.tipo === 'entrada') {
              siguienteStock = Math.max(0, stockActual + cant);
            } else if (op.tipo === 'salida') {
              siguienteStock = Math.max(0, stockActual - cant);
            } else if (op.tipo === 'fijar' && op.nuevoStock !== undefined && op.nuevoStock !== null) {
              siguienteStock = Math.max(0, parseInt(op.nuevoStock) || 0);
            }

            if (currentTipos[idx].stock !== siguienteStock) {
              console.log(`[Licencia] 📦 Operación atómica (${op.tipo}) aplicada a ${currentTipos[idx].nombre}: ${stockActual} -> ${siguienteStock}`);
              currentTipos[idx] = { ...currentTipos[idx], stock: siguienteStock };
              modificado = true;
            }

            appliedSet.add(op.op_id);
            appliedOpIds.push(op.op_id);
            if (opTs > maxProcessedTs) maxProcessedTs = opTs;
          });

          if (modificado) {
            s.setConfig('tiposBotellon', currentTipos);
            huboCambios = true;
          }
          if (appliedOpIds.length > 0) {
            localStorage.setItem('applied_stock_op_ids', JSON.stringify(appliedOpIds.slice(-80)));
          }
          if (maxProcessedTs > localStockTs) {
            localStorage.setItem('ultimo_ajuste_stock_aplicado', String(maxProcessedTs));
          }
        }
      } else if (ajustesRemotos.stock && typeof ajustesRemotos.stock === 'object') {
        const stockTs = parseInt(ajustesRemotos.stock.timestamp || '0') || legacyTopTs;
        if (stockTs > localStockTs) {
          const remoteStocks = ajustesRemotos.stock.stocks || {};
          const currentTipos = s.getConfig('tiposBotellon') || [];
          let modificado = false;
          let faltantes = 0;

          const updatedTipos = currentTipos.map(item => {
            if (item.categoria === 'producto') {
              const byId = (item.id && remoteStocks[String(item.id)] !== undefined) ? remoteStocks[String(item.id)] : undefined;
              const norm = (item.nombre || '').toLowerCase().trim();
              const rawVal = byId !== undefined ? byId : remoteStocks[norm];
              if (rawVal !== undefined) {
                const nuevoVal = parseInt(rawVal);
                if (!isNaN(nuevoVal) && item.stock !== nuevoVal) {
                  console.log(`[Licencia] 📦 Ajuste remoto de stock aplicado a ${item.nombre}: ${item.stock} -> ${nuevoVal}`);
                  modificado = true;
                  return { ...item, stock: nuevoVal };
                }
              }
            }
            return item;
          });

          Object.keys(remoteStocks).forEach(k => {
            const existe = currentTipos.some(item =>
              item.categoria === 'producto' && (String(item.id) === String(k) || (item.nombre || '').toLowerCase().trim() === k)
            );
            if (!existe) faltantes++;
          });

          if (modificado) {
            s.setConfig('tiposBotellon', updatedTipos);
            huboCambios = true;
          }
          if (modificado || faltantes === 0) {
            localStorage.setItem('ultimo_ajuste_stock_aplicado', String(stockTs));
          }
        }
      }

      // 3. Ajuste remoto de mantenimiento de filtros (desde Visor Dueño / Supervisor)
      if (ajustesRemotos.mantenimientoFiltros && ajustesRemotos.mantenimientoFiltros.ultimaFecha) {
        const remMant = ajustesRemotos.mantenimientoFiltros;
        const filtrosTs = parseInt(remMant.timestamp || '0') || (remMant.actualizadoEn ? new Date(remMant.actualizadoEn).getTime() : 0) || legacyTopTs;
        const localFiltrosTs = parseInt(localStorage.getItem('ultimo_ajuste_filtros_aplicado') || '0') || legacyLocalTs;
        const localMant = s.getConfig('mantenimientoFiltros', null);
        const remTime = remMant.actualizadoEn ? new Date(remMant.actualizadoEn).getTime() : 0;
        const localTime = (localMant && localMant.actualizadoEn) ? new Date(localMant.actualizadoEn).getTime() : 0;
        if (filtrosTs > localFiltrosTs && (!localMant || !localTime || remTime > localTime)) {
          s.setConfig('mantenimientoFiltros', remMant);
          localStorage.setItem('ultimo_ajuste_filtros_aplicado', String(filtrosTs));
          console.log('[Licencia] 🧪 Ajuste remoto de mantenimiento de filtros aplicado:', remMant);
          huboCambios = true;
        }
      }

      if (legacyTopTs > legacyLocalTs) {
        localStorage.setItem('ultimo_ajuste_remoto_aplicado', String(legacyTopTs));
      }
    } finally {
      s._suppressCloudSync = prevSuppress;
    }

    if (huboCambios && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('stock-remoto-actualizado'));
    }
    return huboCambios;
  },

  async verificarAjustesRemotosEnCaliente(storeInstance = null) {
    const licenciaLocal = localStorage.getItem('licencia_usuario');
    if (!licenciaLocal) return false;
    try {
      const user = JSON.parse(licenciaLocal);
      if (!user.email) return false;

      const rpcRes = await this._callRpc('rpc_pos_get_ajustes_remotos', {
        p_email: user.email,
        p_device_id: this.getDeviceId()
      });
      if (!rpcRes || !rpcRes.ok) return false;

      if (rpcRes.ajustes_remotos || Array.isArray(rpcRes.catalogo_inicial)) {
        return this.aplicarAjustesRemotosEnMemoria(
          rpcRes.ajustes_remotos || {},
          storeInstance,
          Array.isArray(rpcRes.catalogo_inicial) ? rpcRes.catalogo_inicial : null
        );
      }
    } catch (e) {
      console.warn('[Licencia] Error verificando ajustes remotos en caliente:', e);
    }
    return false;
  },

  mostrarRegistro() {
    const overlay = document.createElement('div');
    overlay.id = 'licencia-overlay';
    overlay.style = `
      position: fixed; top: 0; left: 0; width: 100%; height: 100%;
      background: linear-gradient(135deg, var(--color-primary-900, #1B4332), #0F1117);
      display: flex; align-items: center; justify-content: center;
      z-index: 99999; font-family: var(--font-family, system-ui, sans-serif); color: #fff;
      padding: var(--space-md, 16px);
    `;

    overlay.innerHTML = `
      <div class="card" style="max-width: 460px; width: 100%; padding: var(--space-xl, 24px); background: var(--color-surface, #ffffff); color: var(--color-text-primary, #1e293b); border-radius: var(--radius-lg, 12px); box-shadow: var(--shadow-xl, 0 20px 25px -5px rgba(0,0,0,0.3)); border: 1px solid var(--color-border, #e2e8f0);">
        <div style="text-align: center; margin-bottom: var(--space-lg, 20px);">
          <div style="font-size: 44px; margin-bottom: 8px;">💧</div>
          <h2 style="color: var(--color-primary-900, #1B4332); font-size: 22px; font-weight: 800; margin-bottom: 6px;">Demostración Gratuita</h2>
          <p style="color: var(--color-text-secondary, #64748b); font-size: var(--font-size-base, 14px); line-height: 1.5;">Introduce tu correo electrónico para activar tu período de prueba de 7 días y probar la herramienta.</p>
        </div>
        
        <div style="margin-bottom: var(--space-lg, 20px);">
          <label class="form-label" style="display: block; margin-bottom: 6px; font-weight: 600; font-size: 13px;">Correo Electrónico:</label>
          <input type="email" id="licencia-email" class="form-control" placeholder="ejemplo@correo.com" style="width: 100%; height: 44px; font-size: 15px;" required />
          <div id="licencia-error" style="color: var(--color-danger, #ef4444); font-size: 13px; margin-top: 6px; display: none;"></div>
        </div>

        <button id="btn-activar-licencia" class="btn btn-primary" style="width: 100%; height: 46px; font-size: 15px; font-weight: bold; cursor: pointer;">
          🚀 Activar Prueba de 7 Días
        </button>
      </div>
    `;

    document.body.appendChild(overlay);

    const btn = overlay.querySelector('#btn-activar-licencia');
    const input = overlay.querySelector('#licencia-email');
    const errorDiv = overlay.querySelector('#licencia-error');

    btn.addEventListener('click', async () => {
      const email = input.value.trim().toLowerCase();
      if (!email || !email.includes('@')) {
        errorDiv.textContent = 'Por favor introduce un correo electrónico válido.';
        errorDiv.style.display = 'block';
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Verificando licencia...';
      errorDiv.style.display = 'none';

      try {
        const localDeviceId = this.getDeviceId();
        const deviceInfo = `Browser: ${navigator.userAgent} | Platform: ${navigator.platform} | Registrado: ${new Date().toISOString()}`;

        const rpcRes = await this._callRpc('rpc_pos_register_or_validate', {
          p_email: email,
          p_device_id: localDeviceId,
          p_device_info: deviceInfo
        });

        if (!rpcRes) throw new Error('Error al conectar con el servidor.');

        if (rpcRes.ok === false && rpcRes.error === 'device_mismatch') {
          if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
          this.bloquearDispositivoNoAutorizado(rpcRes.user || { email, device_id: 'BOUND_OTHER' });
          return;
        }

        if (!rpcRes.ok || !rpcRes.user) {
          throw new Error('No se pudo validar o registrar la licencia.');
        }

        const user = rpcRes.user;

        // Guardar licencia localmente
        localStorage.setItem('licencia_usuario', JSON.stringify(user));

        // Validar si está activo y no expirado
        if (!user.activo || this._checkExpirado(user.fecha_registro, user.dias_prueba)) {
          if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
          this.bloquearPantalla();
          return;
        }

        // Remover pantalla de registro
        if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);

        // ☁️ Verificar si hay respaldo en la nube para restaurar automáticamente
        await this.verificarYOfrecerRestauracion(user.email);

      } catch (e) {
        errorDiv.textContent = e.message || 'Ocurrió un error al verificar la licencia. Inténtalo de nuevo.';
        errorDiv.style.display = 'block';
        btn.disabled = false;
        btn.textContent = '🚀 Activar Prueba de 7 Días';
      }
    });
  },

  async verificarYOfrecerRestauracion(email) {
    try {
      const backupInfo = await getCloudBackup(email);
      if (!backupInfo || !backupInfo.backup) {
        window.location.reload();
        return;
      }

      // Si hay respaldo y tiene clientes o ventas:
      if (backupInfo.clientesCount > 0 || backupInfo.ventasCount > 0) {
        const modal = document.createElement('div');
        modal.id = 'modal-restauracion-cloud';
        modal.style = `
          position: fixed; top: 0; left: 0; width: 100%; height: 100%;
          background: rgba(15, 23, 42, 0.85); backdrop-filter: blur(4px);
          display: flex; align-items: center; justify-content: center;
          z-index: 100000; font-family: var(--font-family, system-ui, sans-serif); color: #fff;
          padding: 16px;
        `;

        const fechaStr = backupInfo.ultimaActualizacion
          ? new Date(backupInfo.ultimaActualizacion).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })
          : 'Reciente';

        modal.innerHTML = `
          <div class="card" style="max-width: 460px; width: 100%; padding: 26px; background: #1E293B; color: #F8FAFC; border-radius: 16px; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.5); border: 1px solid #38BDF8; text-align: center;">
            <div style="font-size: 48px; margin-bottom: 8px;">🎉☁️</div>
            <h2 style="color: #38BDF8; font-size: 21px; font-weight: 800; margin-bottom: 6px;">¡Copia de Seguridad Encontrada!</h2>
            <p style="color: #CBD5E1; font-size: 14px; line-height: 1.5; margin-bottom: 16px;">
              Detectamos un respaldo en la nube de tu tienda <strong>${backupInfo.nombreEmpresa}</strong>.
            </p>

            <div style="background: rgba(15, 23, 42, 0.7); padding: 14px; border-radius: 10px; margin-bottom: 20px; border: 1px solid #334155; text-align: left; font-size: 13px; color: #E2E8F0;">
              <div style="margin-bottom: 6px;">👥 <strong>Clientes registrados:</strong> ${backupInfo.clientesCount}</div>
              <div style="margin-bottom: 6px;">💧 <strong>Historial de ventas:</strong> ${backupInfo.ventasCount}</div>
              <div style="margin-bottom: 6px;">📦 <strong>Productos y precios:</strong> ${backupInfo.productosCount}</div>
              <div style="color: #94A3B8; font-size: 12px; margin-top: 8px; border-top: 1px solid #334155; padding-top: 6px;">
                🕒 Última actualización: <strong>${fechaStr}</strong>
              </div>
            </div>

            <p style="color: #94A3B8; font-size: 13px; margin-bottom: 20px;">
              ¿Deseas restaurar todos tus clientes, deudas y catálogo en este equipo ahora?
            </p>

            <div style="display: flex; flex-direction: column; gap: 10px;">
              <button id="btn-confirmar-restaurar-login" class="btn btn-primary" style="height: 46px; font-size: 15px; font-weight: 700; background: #0284C7; border: none; border-radius: 8px; cursor: pointer; color: white;">
                🔄 Sí, Restaurar Todos Mis Datos
              </button>
              <button id="btn-omitir-restaurar-login" style="height: 38px; font-size: 13px; background: transparent; border: 1px solid #475569; color: #94A3B8; border-radius: 8px; cursor: pointer;">
                Empezar con tienda vacía
              </button>
            </div>
          </div>
        `;

        document.body.appendChild(modal);

        modal.querySelector('#btn-confirmar-restaurar-login').addEventListener('click', async (e) => {
          const btn = e.target;
          btn.disabled = true;
          btn.textContent = '⏳ Restaurando datos...';
          const res = await restoreFromCloud(email);
          if (res.success) {
            btn.textContent = '✅ ¡Restaurado con éxito!';
            setTimeout(() => {
              window.location.reload();
            }, 800);
          } else {
            alert('Error al restaurar: ' + res.message);
            btn.disabled = false;
            btn.textContent = '🔄 Reintentar Restauración';
          }
        });

        modal.querySelector('#btn-omitir-restaurar-login').addEventListener('click', () => {
          window.location.reload();
        });
      } else {
        window.location.reload();
      }
    } catch (e) {
      console.warn('[Licencia] Error al verificar respaldo cloud al inicio:', e);
      window.location.reload();
    }
  },

  bloquearDispositivoNoAutorizado(user) {
    const oldOverlay = document.getElementById('licencia-overlay');
    if (oldOverlay && oldOverlay.parentNode) oldOverlay.parentNode.removeChild(oldOverlay);

    const overlay = document.createElement('div');
    overlay.id = 'licencia-overlay';
    overlay.style = `
      position: fixed; top: 0; left: 0; width: 100%; height: 100%;
      background: linear-gradient(135deg, #0F172A, #020617);
      display: flex; align-items: center; justify-content: center;
      z-index: 99999; font-family: var(--font-family, system-ui, sans-serif); color: #fff;
      padding: 16px;
    `;

    const userEmail = user?.email || 'tu cuenta';
    const whatsappMsg = encodeURIComponent(`Hola, necesito autorizar el cambio de equipo para mi cuenta de WaterApp: ${userEmail}`);

    overlay.innerHTML = `
      <div class="card" style="max-width: 480px; width: 100%; padding: 28px; background: #1E293B; color: #F8FAFC; border-radius: 16px; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.5); border: 1px solid #334155; text-align: center;">
        <div style="font-size: 52px; margin-bottom: 12px;">💻🔒</div>
        <h2 style="color: #F87171; font-size: 22px; font-weight: 800; margin-bottom: 8px;">Licencia Activa en Otro Equipo</h2>
        
        <div style="background: rgba(0, 0, 0, 0.3); padding: 8px 14px; border-radius: 8px; font-family: monospace; font-size: 13px; margin-bottom: 16px; color: #94A3B8; display: inline-block; border: 1px solid #334155;">
          Cuenta: <strong style="color:#38BDF8;">${userEmail}</strong>
        </div>

        <p style="color: #CBD5E1; font-size: 14px; line-height: 1.6; margin-bottom: 20px; text-align: left;">
          Por seguridad de tu inventario y según los términos de tu licencia, cada <strong>Punto de Venta</strong> funciona en un único equipo autorizado.
          <br><br>
          Esta cuenta ya se encuentra activa en otra computadora o navegador. Si cambiaste de equipo, formateaste la máquina o deseas habilitar una caja adicional, por favor comunícate con Soporte Técnico para autorizar este acceso.
        </p>
        
        <a href="https://wa.me/584166315114?text=${whatsappMsg}" target="_blank" class="btn btn-primary" style="display: flex; align-items: center; justify-content: center; width: 100%; height: 48px; font-size: 15px; font-weight: 700; text-decoration: none; margin-bottom: 14px; background: #25D366; color: #fff; border: none; border-radius: 8px;">
          💬 Solicitar Autorización por WhatsApp
        </a>

        <div style="border-top: 1px solid #334155; padding-top: 14px;">
          <button id="btn-cambiar-cuenta-bloqueo" style="width: 100%; height: 38px; font-size: 13px; background: transparent; border: 1px solid #475569; color: #94A3B8; cursor: pointer; border-radius: 8px; font-weight: 500;">
            🔑 Usar otra cuenta / Ingresar otro correo
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const btnCambiar = overlay.querySelector('#btn-cambiar-cuenta-bloqueo');
    if (btnCambiar) {
      btnCambiar.addEventListener('click', () => {
        localStorage.removeItem('licencia_usuario');
        window.location.reload();
      });
    }
  },

  bloquearPantalla() {
    const oldOverlay = document.getElementById('licencia-overlay');
    if (oldOverlay && oldOverlay.parentNode) oldOverlay.parentNode.removeChild(oldOverlay);

    // Obtener información del correo registrado localmente si existe
    const licenciaLocal = localStorage.getItem('licencia_usuario');
    let emailInfo = '';
    if (licenciaLocal) {
      try {
        const user = JSON.parse(licenciaLocal);
        if (user && user.email) {
          emailInfo = `<div style="background: rgba(0, 0, 0, 0.05); padding: 8px var(--space-md, 16px); border-radius: var(--radius-sm, 4px); font-family: monospace; font-size: var(--font-size-sm, 13px); margin-bottom: var(--space-md, 16px); color: var(--color-text-secondary, #64748b); display: inline-block;">Cuenta activa: ${user.email}</div>`;
        }
      } catch (e) {
        console.error(e);
      }
    }

    const overlay = document.createElement('div');
    overlay.id = 'licencia-overlay';
    overlay.style = `
      position: fixed; top: 0; left: 0; width: 100%; height: 100%;
      background: linear-gradient(135deg, #1A1D26, #0F1117);
      display: flex; align-items: center; justify-content: center;
      z-index: 99999; font-family: var(--font-family, system-ui, sans-serif); color: #fff;
      padding: var(--space-md, 16px);
    `;

    overlay.innerHTML = `
      <div class="card" style="max-width: 450px; width: 100%; padding: var(--space-xl, 24px); background: var(--color-surface, #ffffff); color: var(--color-text-primary, #1e293b); border-radius: var(--radius-lg, 12px); box-shadow: var(--shadow-xl, 0 20px 25px -5px rgba(0,0,0,0.3)); border: 1px solid var(--color-border, #e2e8f0); text-align: center;">
        <div style="font-size: 50px; margin-bottom: var(--space-md, 16px);">🔒</div>
        <h2 style="color: var(--color-danger, #ef4444); font-size: 24px; margin-bottom: var(--space-sm, 8px);">Demostración Expirada</h2>
        ${emailInfo}
        <p style="color: var(--color-text-secondary, #64748b); font-size: var(--font-size-base, 14px); line-height: 1.5; margin-bottom: var(--space-lg, 20px);">
          Tu período de prueba ha finalizado o la cuenta está inactiva. Para continuar administrando tus recargas de agua con todas las funciones activadas, por favor contáctanos para adquirir una licencia completa.
        </p>
        
        <a href="https://wa.me/584166315114?text=Hola,%20quiero%20adquirir%20la%20licencia%20de%20WaterApp" target="_blank" class="btn btn-primary" style="display: flex; align-items: center; justify-content: center; width: 100%; height: 46px; font-size: var(--font-size-md, 15px); font-weight: bold; text-decoration: none; margin-bottom: var(--space-md, 16px);">
          💬 Solicitar Licencia Completa
        </a>

        <div style="margin-top: var(--space-sm, 8px); border-top: 1px solid var(--color-border, #e2e8f0); padding-top: var(--space-md, 16px);">
          <button id="btn-cambiar-licencia" class="btn btn-secondary" style="width: 100%; height: 40px; font-size: var(--font-size-sm, 13px); background: transparent; border: 1px solid var(--color-border, #e2e8f0); color: var(--color-text-secondary, #64748b); cursor: pointer; border-radius: var(--radius-sm, 4px); font-weight: 500;">
            🔑 Usar otra cuenta / Registrar otro correo
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const btnCambiar = overlay.querySelector('#btn-cambiar-licencia');
    if (btnCambiar) {
      btnCambiar.addEventListener('click', () => {
        if (confirm('¿Seguro que deseas usar otra cuenta? Esto eliminará la sesión local actual.')) {
          localStorage.removeItem('licencia_usuario');
          window.location.reload();
        }
      });
    }
  }
};

if (typeof window !== 'undefined') {
  window.Licencia = Licencia;
}
