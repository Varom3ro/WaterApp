// ============================================
// WaterApp - Sincronización en la Nube (Cloud Sync)
// ============================================

import { store } from './store.js';
import { Utils } from './utils.js';
import { esCuentaRefillH2O, cargarMetasRefillDesdeNube } from './refill-metas.js';

const SUPABASE_RPC_URL = 'https://nxfilgwpguqlrjlfnnwt.supabase.co/rest/v1/rpc';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im54ZmlsZ3dwZ3VxbHJqbGZubnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODgyMTU0NDQsImV4cCI6MjEwMzc5MTQ0NH0.ZSx3dudM_cmqJL5qkpOtfJBTSQhIdd4GShkZp2t3n_s';

async function _callCloudRpc(fnName, params) {
  const res = await fetch(`${SUPABASE_RPC_URL}/${fnName}`, {
    method: 'POST',
    headers: {
      'apikey': SUPABASE_KEY,
      'Authorization': `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(params || {})
  });
  const dateHeader = res.headers.get('date');
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return { ok: false, data: null, errorText: errText, dateHeader };
  }
  const json = await res.json();
  return { ok: true, data: json, errorText: null, dateHeader };
}

let _syncDebounceTimer = null;
let _syncWaiters = [];
let _syncInFlight = null;
let _syncPendingAuto = false;

async function _runSingleFlightSync(isManual) {
  while (_syncInFlight) {
    if (!isManual) {
      _syncPendingAuto = true;
      return _syncInFlight;
    }
    await _syncInFlight.catch(() => {});
  }
  const run = (async () => {
    try {
      let ok = await _executeSyncToCloud(isManual);
      while (_syncPendingAuto) {
        _syncPendingAuto = false;
        ok = await _executeSyncToCloud(false);
      }
      return ok;
    } finally {
      _syncInFlight = null;
    }
  })();
  _syncInFlight = run;
  return run;
}

export function syncToCloud(isManual = false) {
  if (isManual) {
    if (_syncDebounceTimer) {
      clearTimeout(_syncDebounceTimer);
      _syncDebounceTimer = null;
    }
    const waiters = _syncWaiters;
    _syncWaiters = [];
    const p = _runSingleFlightSync(true);
    waiters.forEach(w => p.then(w.resolve, w.reject));
    return p;
  }

  return new Promise((resolve, reject) => {
    _syncWaiters.push({ resolve, reject });
    if (_syncDebounceTimer) clearTimeout(_syncDebounceTimer);
    _syncDebounceTimer = setTimeout(() => {
      _syncDebounceTimer = null;
      const waiters = _syncWaiters;
      _syncWaiters = [];
      const p = _runSingleFlightSync(false);
      waiters.forEach(w => p.then(w.resolve, w.reject));
    }, 600);
  });
}

async function _executeSyncToCloud(isManual = false) {
  const licenciaLocal = localStorage.getItem('licencia_usuario');
  if (!licenciaLocal) return;

  // 📡 1. Verificar y absorber ajustes remotos emitidos por el Supervisor en caliente (Stock y Tanque)
  try {
    if (typeof window !== 'undefined' && window.Licencia && typeof window.Licencia.verificarAjustesRemotosEnCaliente === 'function') {
      await window.Licencia.verificarAjustesRemotosEnCaliente(store);
    }
  } catch (eRem) {
    console.warn('[CloudSync] Error verificando ajustes remotos:', eRem);
  }

  try {
    const user = JSON.parse(licenciaLocal);
    const email = user.email;
    if (!email) return;

    if (esCuentaRefillH2O(email)) {
      cargarMetasRefillDesdeNube(store, false).catch(() => {});
    }

    const ventas = store.getAll('ventas') || [];
    const inventario = store.getInventarioActual();
    const tipos = store.getConfig('tiposBotellon') || [];
    const mermas = store.getAll('mermas') || [];
    const empresaNombre = store.getConfig('empresaNombre') || 'Tu Empresa';
    const tasa = parseFloat(store.getConfig('tasaCambio')) || 40.00;

    // Calcular ventas de hoy usando fecha local
    const now = new Date();
    const hoyLocalStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const dayStart = new Date(hoyLocalStr + 'T00:00:00');
    const dayEnd = new Date(hoyLocalStr + 'T23:59:59');

    const ventasHoy = ventas.filter(v => {
      if (!v.fecha) return false;
      const d = new Date(v.fecha);
      return d >= dayStart && d <= dayEnd;
    });

    const abonos = store.getAll('abonos') || [];
    const abonosHoy = abonos.filter(a => {
      if (!a.fecha) return false;
      const d = new Date(a.fecha);
      return d >= dayStart && d <= dayEnd;
    });

    let totalUSD = 0;
    let totalFacturadoUSD = 0;
    let cobrosCreditoUSD = 0;
    let botellones = 0;
    let litros = 0;
    let efectivoUSD = 0;
    let efectivoBs = 0;
    let efectivoBsUSD = 0;
    let pagoMovil = 0;
    let pagoMovilBs = 0;
    let punto = 0;
    let puntoBs = 0;
    let transferencia = 0;
    let credito = 0;

    // Mapa dinámico de métodos de pago (estándar y personalizados)
    const allMetodosConfig = (typeof store.getMetodosPago === 'function')
      ? store.getMetodosPago(false).filter(m => m.id !== 'saldo_favor')
      : [
          { id: 'efectivo_usd', label: 'Efectivo USD', icon: '💵', moneda: 'USD', color: 'var(--primary)' },
          { id: 'efectivo_bs', label: 'Efectivo Bs', icon: '💴', moneda: 'Bs', color: '#10B981' },
          { id: 'pago_movil', label: 'Pago Móvil', icon: '📱', moneda: 'Bs', color: '#8B5CF6' },
          { id: 'punto', label: 'Punto de Venta', icon: '💳', moneda: 'Bs', color: '#06B6D4' },
          { id: 'transferencia', label: 'Transferencia', icon: '🏦', moneda: 'Bs', color: 'var(--warning)' }
        ];

    const metodosMap = {};
    allMetodosConfig.forEach(m => {
      metodosMap[m.id] = {
        id: m.id,
        label: m.label,
        icon: m.icon || '💳',
        moneda: m.moneda || 'Bs',
        color: m.color || '#3B82F6',
        totalUSD: 0,
        totalBs: 0,
        cantidadVentas: 0
      };
    });

    ventasHoy.forEach(v => {
      const isSinCobro = (v.tipo === 'convenio' || v.tipo === 'garantia' || v.tipo === 'cortesia');
      const vTotal = isSinCobro ? 0 : (parseFloat(v.total) || 0);
      totalFacturadoUSD += vTotal;
      botellones += (parseInt(v.botellones) || 0);
      litros += (parseFloat(v.litrosTotales) || (parseInt(v.botellones) || 0) * 20 || 0);

      if (v.tipo === 'credito') {
        credito += vTotal;
      } else if (!isSinCobro) {
        if (v.pagos && Array.isArray(v.pagos) && v.pagos.length > 0) {
          v.pagos.forEach(p => {
            const m = parseFloat(p.monto) || 0;
            const currentTasa = parseFloat(p.tasa) || tasa;
            let metId = p.metodo || 'efectivo_usd';
            if (metId === 'punto_venta') metId = 'punto';
            if (metId === 'saldo_favor') return; // Consumo de abono previo: no es dinero ingresado hoy
            totalUSD += m;
            const montoBs = p.montoBs ? parseFloat(p.montoBs) : (m * currentTasa);

            if (!metodosMap[metId]) {
              metodosMap[metId] = {
                id: metId,
                label: p.metodoNombre || metId,
                icon: '💳',
                moneda: 'Bs',
                color: '#3B82F6',
                totalUSD: 0,
                totalBs: 0,
                cantidadVentas: 0
              };
            }

            metodosMap[metId].totalUSD += m;
            metodosMap[metId].totalBs += montoBs;
            metodosMap[metId].cantidadVentas += 1;

            if (metId === 'efectivo_usd') efectivoUSD += m;
            else if (metId === 'efectivo_bs') { efectivoBsUSD += m; efectivoBs += montoBs; }
            else if (metId === 'pago_movil') { pagoMovil += m; pagoMovilBs += montoBs; }
            else if (metId === 'punto') { punto += m; puntoBs += montoBs; }
            else if (metId === 'transferencia') { transferencia += m; }
          });
        } else {
          let metId = v.metodoPago || 'efectivo_usd';
          if (metId === 'punto_venta') metId = 'punto';
          if (metId === 'saldo_favor') return;
          totalUSD += vTotal;
          const montoBs = vTotal * tasa;

          if (!metodosMap[metId]) {
            metodosMap[metId] = {
              id: metId,
              label: metId,
              icon: '💳',
              moneda: 'Bs',
              color: '#3B82F6',
              totalUSD: 0,
              totalBs: 0,
              cantidadVentas: 0
            };
          }

          metodosMap[metId].totalUSD += vTotal;
          metodosMap[metId].totalBs += montoBs;
          metodosMap[metId].cantidadVentas += 1;

          if (metId === 'efectivo_usd') efectivoUSD += vTotal;
          else if (metId === 'efectivo_bs') { efectivoBsUSD += vTotal; efectivoBs += montoBs; }
          else if (metId === 'pago_movil') { pagoMovil += vTotal; pagoMovilBs += montoBs; }
          else if (metId === 'punto') { punto += vTotal; puntoBs += montoBs; }
          else if (metId === 'transferencia') { transferencia += vTotal; }
        }
      }
    });

    // Sumar abonos cobrados hoy al dinero real ingresado y a sus métodos de pago
    abonosHoy.forEach(a => {
      if (!a || a.esExcedenteVenta || a.referencia === 'Excedente de venta') return;
      const m = parseFloat(a.monto) || 0;
      if (m <= 0) return;
      const currentTasa = parseFloat(a.tasa) || tasa;
      let metId = a.metodo || 'efectivo_usd';
      if (metId === 'punto_venta') metId = 'punto';
      const montoBs = a.montoBs ? parseFloat(a.montoBs) : (m * currentTasa);

      cobrosCreditoUSD += m;
      totalUSD += m;

      if (!metodosMap[metId]) {
        metodosMap[metId] = {
          id: metId,
          label: a.metodoNombre || metId,
          icon: '💳',
          moneda: 'Bs',
          color: '#3B82F6',
          totalUSD: 0,
          totalBs: 0,
          cantidadVentas: 0
        };
      }

      metodosMap[metId].totalUSD += m;
      metodosMap[metId].totalBs += montoBs;
      metodosMap[metId].cantidadVentas += 1;

      if (metId === 'efectivo_usd') efectivoUSD += m;
      else if (metId === 'efectivo_bs') { efectivoBsUSD += m; efectivoBs += montoBs; }
      else if (metId === 'pago_movil') { pagoMovil += m; pagoMovilBs += montoBs; }
      else if (metId === 'punto') { punto += m; puntoBs += montoBs; }
      else if (metId === 'transferencia') { transferencia += m; }
    });

    // Lista de métodos ordenada para el visor
    const desgloseMetodos = [];
    const processedIds = new Set();
    const ordenBase = ['efectivo_bs', 'efectivo_usd', 'pago_movil', 'punto', 'transferencia', 'credito'];

    metodosMap['credito'] = {
      id: 'credito',
      label: 'Crédito',
      icon: '📋',
      moneda: 'USD',
      color: '#F43F5E',
      totalUSD: credito,
      totalBs: credito * tasa,
      cantidadVentas: 0
    };
    
    ordenBase.forEach(id => {
      const item = metodosMap[id];
      if (item) {
        processedIds.add(id);
        desgloseMetodos.push(item);
      }
    });

    Object.values(metodosMap).forEach(item => {
      if (!processedIds.has(item.id)) {
        processedIds.add(item.id);
        desgloseMetodos.push(item);
      }
    });

    const totalBs = totalUSD * tasa;

    const clientes = store.getAll('clientes') || [];

    // 🛡️ ESCUDO PROTECTOR ANTI-SOBRESCRITURA:
    // Si este dispositivo tiene 0 ventas y 0 clientes (recién instalado o datos locales borrados),
    // comprobar si la tienda ya tiene datos en la nube para NO borrar el respaldo ni los datos con ceros.
    const deviceId = localStorage.getItem('waterapp_device_uuid') || '';
    if (ventas.length === 0 && clientes.length === 0 && !isManual) {
      try {
        const checkRpc = await _callCloudRpc('rpc_pos_get_cloud_backup', {
          p_email: email,
          p_device_id: deviceId
        });
        if (checkRpc.ok && checkRpc.data && checkRpc.data.ok && checkRpc.data.data) {
          const remote = checkRpc.data.data;
          const hasBackup = remote.respaldo_completo && (
            (remote.respaldo_completo.clientes && remote.respaldo_completo.clientes.length > 0) ||
            (remote.respaldo_completo.ventas && remote.respaldo_completo.ventas.length > 0)
          );
          const remoteTotalMes = remote.analisis_mes?.totalMesUSD || 0;
          const remoteLitros = remote.nivel_tanque?.litros || 0;
          const remoteMovs = remote.ultimos_movimientos?.length || 0;

          if (hasBackup || remoteTotalMes > 0 || remoteLitros > 0 || remoteMovs > 0) {
            console.log('[CloudSync] 🛡️ Dispositivo vacío detectado. Se protegen datos activos de la nube (respaldo, tanque, mes).');
            if (remoteLitros > 0 && (!inventario.litros || inventario.litros === 0)) {
              store.setConfig('inventario', remote.nivel_tanque);
            }
            return true;
          }
        }
      } catch (checkErr) {
        console.warn('[CloudSync] Error al verificar datos remotos:', checkErr);
      }
    }

    // Mermas de hoy
    const mermasHoy = mermas.filter(m => {
      if (!m.fecha) return false;
      const d = new Date(m.fecha);
      return d >= dayStart && d <= dayEnd;
    });
    const mermasLavadoHoy = ventasHoy.reduce((s, v) => {
      if (v.litrosMermaLavado !== undefined) return s + (parseFloat(v.litrosMermaLavado) || 0);
      const nominal = (parseFloat(v.litrosTotales) || (parseInt(v.botellones) || 0) * 20 || 0);
      return s + (store.calcularMermaLavado ? store.calcularMermaLavado(nominal) : (nominal * 0.05));
    }, 0);
    const litrosMermasHoy = Math.round((mermasHoy.reduce((s, m) => s + (parseFloat(m.litros) || 0), 0) + mermasLavadoHoy) * 100) / 100;

    // Últimos movimientos (ventas + mermas)
    // 🛡️ Ordenar cronológicamente ANTES de extraer para asegurar que siempre se tomen las ventas más recientes
    const ultimosMovs = [];
    const ventasCronologicas = [...ventas]
      .filter(v => v && v.fecha)
      .sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

    // 🛡️ Extraer movimientos de los últimos 5 días completos por fecha calendario (o al menos 60 movimientos)
    const fechaCincoDiasAtras = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 4, 0, 0, 0);
    const cincoDiasAtrasISO = `${fechaCincoDiasAtras.getFullYear()}-${String(fechaCincoDiasAtras.getMonth() + 1).padStart(2, '0')}-${String(fechaCincoDiasAtras.getDate()).padStart(2, '0')}`;

    const ventas5Dias = ventasCronologicas.filter(v => {
      if (!v || !v.fecha) return false;
      const vIso = v.fecha.substring(0, 10);
      return vIso >= cincoDiasAtrasISO;
    });
    // Garantizar que cubra los 5 días reales (o mínimo las últimas 60 ventas si estuvo cerrada)
    const ventasAIncluir = (ventas5Dias.length >= 60) ? ventas5Dias : ventasCronologicas.slice(0, 120);

    ventasAIncluir.forEach(v => {
      let metodoLabel = '💵 Pagado';
      if (v.tipo === 'credito') metodoLabel = '📋 Crédito';
      else if (v.tipo === 'cortesia') metodoLabel = '🎁 Cortesía';
      else if (v.tipo === 'garantia') metodoLabel = '🛡️ Garantía';
      else if (v.tipo === 'convenio') metodoLabel = '🤝 Convenio';
      else if (v.total === 0) metodoLabel = '🎁 Cortesía';
      else if (v.pagos && v.pagos[0]) {
        const m = v.pagos[0].metodo;
        const allM = store.getMetodosPago(false);
        const found = allM.find(item => item.id === m);
        if (found) {
          metodoLabel = `${found.icon || '💳'} ${found.label}`;
        } else if (m === 'pago_movil') metodoLabel = '📱 Pago Móvil';
        else if (m === 'punto_venta' || m === 'punto') metodoLabel = '💳 Punto Venta';
        else if (m === 'transferencia') metodoLabel = '🏦 Transferencia';
        else if (m === 'efectivo_usd') metodoLabel = '💵 Efectivo $';
        else if (typeof m === 'string' && (m.startsWith('custom_') || m.includes('custom_'))) {
          if (m === 'custom_mvwf8mbn1jio') metodoLabel = '💳 Punto fiscal';
          else if (m === 'custom_mw0v6kozkqrv') metodoLabel = '💳 Zelle';
          else metodoLabel = '💳 Punto de Venta (B)';
        }
      }

      const horaStr = (typeof Utils.formatTime === 'function')
        ? Utils.formatTime(v.fecha)
        : (v.fecha ? new Date(v.fecha).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }) : '');

      let descMov = '';
      if (v.detalles && Array.isArray(v.detalles) && v.detalles.length > 0) {
        descMov = v.detalles.map(d => {
          if (d.categoria === 'servicio') {
            return `🛵 ${d.nombre || 'Delivery'}`;
          }
          const prod = tipos.find(t => t.id === d.tipoBotellonId);
          let prodName = prod ? prod.nombre : (d.nombre || 'Recarga');
          if ((d.categoria === 'relleno' || (prod && prod.categoria === 'relleno') || (!d.categoria && (!prod || prod.categoria !== 'producto'))) && /botell[oó]n/i.test(prodName) && !/nuevo/i.test(prodName)) {
            prodName = prodName.replace(/botell[oó]nes?/gi, 'Recarga');
          }
          return `${d.cantidad || 1} ${prodName}`;
        }).join(' + ');
      } else if (v.delivery > 0 && (!v.botellones || v.botellones === 0)) {
        descMov = `🛵 ${v.deliveryTipoNombre || 'Servicio de Delivery'}`;
      } else {
        descMov = `${v.botellones || 1} Recarga(s)`;
      }

      ultimosMovs.push({
        hora: horaStr,
        fecha: v.fecha,
        tipo: 'Venta',
        icono: '💧',
        descripcion: descMov,
        detalles: v.detalles || [],
        monto: Utils.formatCurrency(v.total),
        metodo: metodoLabel,
        cliente: v.clienteNombre || 'Cliente Mostrador'
      });
    });

    const mermasCronologicas = [...mermas]
      .filter(m => m && m.fecha)
      .sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

    const mermas5Dias = mermasCronologicas.filter(m => {
      if (!m || !m.fecha) return false;
      const mIso = m.fecha.substring(0, 10);
      return mIso >= cincoDiasAtrasISO;
    });
    const mermasAIncluir = (mermas5Dias.length > 0) ? mermas5Dias : mermasCronologicas.slice(0, 15);

    mermasAIncluir.forEach(m => {
      const horaMerma = (typeof Utils.formatTime === 'function')
        ? Utils.formatTime(m.fecha)
        : (m.fecha ? new Date(m.fecha).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }) : '');

      ultimosMovs.push({
        hora: horaMerma,
        fecha: m.fecha,
        tipo: 'Merma',
        icono: '🧹',
        descripcion: m.motivo || 'Lavado de botellones',
        monto: `${m.litros} L`,
        metodo: 'Tanque',
        cliente: 'Interno'
      });
    });

    // Ordenar cronológicamente descendente
    ultimosMovs.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

    // Nivel tanque
    const nivelPct = inventario.capacidadTanque > 0
      ? Math.round((inventario.litros / inventario.capacidadTanque) * 100)
      : 0;

    // Stock de productos físicos
    const prodsFisicos = tipos.filter(t => t.categoria === 'producto').map(p => ({
      id: p.id,
      nombre: p.nombre,
      stock: p.stock !== undefined ? p.stock : 0,
      precio: p.precio || 0
    }));

    // Análisis del mes acumulado (Ingreso real cobrado vs crédito)
    const mesActualStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const ventasMes = ventas.filter(v => {
      if (!v.fecha) return false;
      return v.fecha.startsWith(mesActualStr);
    });
    const abonosMes = abonos.filter(a => {
      if (!a.fecha) return false;
      return a.fecha.startsWith(mesActualStr);
    });
    const totalMesUSD = ventasMes.reduce((s, v) => {
      if (['credito', 'convenio', 'garantia', 'cortesia'].includes(v.tipo)) return s;
      if (v.pagos && Array.isArray(v.pagos) && v.pagos.length > 0) {
        const pagadoReal = v.pagos.reduce((acc, p) => p.metodo === 'saldo_favor' ? acc : acc + (parseFloat(p.monto) || 0), 0);
        return s + pagadoReal;
      }
      if (v.metodoPago === 'saldo_favor') return s;
      return s + (parseFloat(v.total) || 0);
    }, 0) + abonosMes.reduce((s, a) => s + (parseFloat(a.monto) || 0), 0);
    const totalMesBs = totalMesUSD * tasa;
    const totalBotellonesMes = ventasMes.reduce((s, v) => s + (parseInt(v.botellones) || 0), 0);

    // 🛡️ Cálculo de la semana actual (Lunes a Domingo) para reportes y metas de Visor sin requerir descarga de respaldo completo
    const nowDay = now.getDay();
    const diffToMonday = (nowDay === 0 ? -6 : 1) - nowDay;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday, 0, 0, 0);
    const mondayISO = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;

    const ventasSemana = ventas.filter(v => {
      if (!v.fecha) return false;
      const vIso = v.fecha.substring(0, 10);
      return vIso >= mondayISO;
    });
    const abonosSemana = abonos.filter(a => {
      if (!a.fecha) return false;
      const aIso = a.fecha.substring(0, 10);
      return aIso >= mondayISO;
    });

    let totalSemanaUSD = 0;
    let botellonesSemana = 0;
    let litrosSemana = 0;
    ventasSemana.forEach(v => {
      const isSinCobro = ['convenio', 'garantia', 'cortesia'].includes(v.tipo);
      const b = parseInt(v.botellones) || 0;
      botellonesSemana += b;
      litrosSemana += parseFloat(v.litrosTotales) || (b * 20);
      if (v.tipo === 'credito' || isSinCobro) return;
      if (v.pagos && Array.isArray(v.pagos) && v.pagos.length > 0) {
        v.pagos.forEach(p => {
          if (!p || p.metodo === 'saldo_favor') return;
          const val = parseFloat(p.montoUSD !== undefined ? p.montoUSD : p.monto);
          if (!isNaN(val) && val > 0) totalSemanaUSD += val;
        });
      } else if (v.metodoPago !== 'saldo_favor') {
        const val = parseFloat(v.total);
        if (!isNaN(val) && val > 0) totalSemanaUSD += val;
      }
    });
    abonosSemana.forEach(a => {
      if (!a || a.esExcedenteVenta || a.referencia === 'Excedente de venta') return;
      const val = parseFloat(a.monto);
      if (!isNaN(val) && val > 0) totalSemanaUSD += val;
    });
    totalSemanaUSD = Math.round(totalSemanaUSD * 100) / 100;

    // Análisis de productos más vendidos reales
    const productCounts = {};
    ventas.forEach(v => {
      if (v.detalles && Array.isArray(v.detalles) && v.detalles.length > 0) {
        v.detalles.forEach(it => {
          const prod = tipos.find(t => t.id === it.tipoBotellonId);
          const name = prod ? prod.nombre : (it.nombre || 'Botellón 20 Litros');
          const cant = parseInt(it.cantidad) || 1;
          productCounts[name] = (productCounts[name] || 0) + cant;
        });
      } else if (v.items && Array.isArray(v.items) && v.items.length > 0) {
        v.items.forEach(it => {
          const prod = tipos.find(t => t.id === (it.tipoBotellonId || it.id));
          const name = prod ? prod.nombre : (it.nombre || it.nombreTipo || 'Botellón 20 Litros');
          const cant = parseInt(it.cantidad) || 1;
          productCounts[name] = (productCounts[name] || 0) + cant;
        });
      } else {
        const bot = parseInt(v.botellones) || 1;
        productCounts['Botellón 20 Litros'] = (productCounts['Botellón 20 Litros'] || 0) + bot;
      }
    });

    const totalItemsSold = Object.values(productCounts).reduce((a, b) => a + b, 0) || 1;
    const productosMasVendidos = Object.entries(productCounts)
      .map(([nombre, cantidad]) => ({
        nombre,
        cantidad,
        porcentaje: Math.round((cantidad / totalItemsSold) * 100)
      }))
      .sort((a, b) => b.cantidad - a.cantidad)
      .slice(0, 5);

    // Ventas por día de la semana (Lun a Dom) reales
    const diasSemana = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const ventasPorDia = { 'Lun': 0, 'Mar': 0, 'Mié': 0, 'Jue': 0, 'Vie': 0, 'Sáb': 0, 'Dom': 0 };
    
    ventas.forEach(v => {
      if (v.fecha) {
        const dayIdx = new Date(v.fecha).getDay();
        const dayName = diasSemana[dayIdx];
        if (ventasPorDia.hasOwnProperty(dayName)) {
          ventasPorDia[dayName] += (parseFloat(v.total) || 0);
        }
      }
    });

    let maxDia = 'Lun';
    let maxMonto = 0;
    Object.entries(ventasPorDia).forEach(([d, m]) => {
      if (m > maxMonto) {
        maxMonto = m;
        maxDia = d;
      }
    });

    // 🛡️ Sincronización Inteligente de 2 Niveles:
    // Nivel 1: Sincronización en vivo ultraligera (~15-30 KB) en cada venta para no saturar internet.
    // Nivel 2: Respaldo histórico completo (Plan Plus) al cerrar caja (isManual=true) o cada 4 horas.
    const lastFullBackupTime = parseInt(localStorage.getItem('waterapp_last_full_backup_time') || '0');
    const fourHoursMs = 4 * 60 * 60 * 1000;
    const shouldIncludeFullBackup = isManual || (Date.now() - lastFullBackupTime > fourHoursMs);

    let respaldoObj = null;
    if (shouldIncludeFullBackup) {
      try {
        const backupStr = store.exportData();
        respaldoObj = JSON.parse(backupStr);
        // 🛡️ Filtro de seguridad de tamaño: Evitar que imágenes gigantes bloqueen el respaldo o agoten el timeout en Supabase
        if (respaldoObj && Array.isArray(respaldoObj.configuracion)) {
          respaldoObj.configuracion = respaldoObj.configuracion.map(c => {
            if (c.id === 'empresaLogo' && typeof c.value === 'string' && c.value.length > 70000) {
              return { ...c, value: './img/logo.png' };
            }
            if ((c.id === 'adminPassword' || c.id === 'operarioPassword') && typeof c.value === 'string' && c.value.length > 0 && !c.value.startsWith('h_')) {
              return { ...c, value: store._hashStr(c.value) };
            }
            return c;
          });
          // Inyectar arqueos y turnos en la configuración del respaldo para que persistan en la nube
          try {
            const arqs = JSON.parse(localStorage.getItem('tuempresa_arqueos') || '[]');
            const trns = JSON.parse(localStorage.getItem('tuempresa_turnos') || localStorage.getItem('tuempresa_turnos_caja') || '[]');
            respaldoObj.configuracion.push({ id: 'tuempresa_arqueos', value: arqs });
            respaldoObj.configuracion.push({ id: 'tuempresa_turnos', value: trns });
          } catch(e) {}
        }
      } catch (bErr) {
        console.warn('[CloudSync] Error generando snapshot de respaldo:', bErr);
      }
    }

    // 🛡️ Detección de Arqueos y Cierres de Caja para el Visor Ejecutivo
    let arqueosLocales = [];
    let turnosLocales = [];
    try {
      arqueosLocales = JSON.parse(localStorage.getItem('tuempresa_arqueos') || '[]');
      turnosLocales = JSON.parse(localStorage.getItem('tuempresa_turnos') || localStorage.getItem('tuempresa_turnos_caja') || '[]');
    } catch(e) {}

    const hoy = hoyLocalStr;
    const arqHoy = arqueosLocales.find(a => (a.fecha || '').trim() === hoy);
    const turnosHoy = turnosLocales.filter(t => (t.fecha || '').trim() === hoy);
    const ultimoTurno = turnosHoy.length > 0 ? turnosHoy[turnosHoy.length - 1] : null;

    let cierreHoyInfo = {
      cerrado: false,
      estado: 'en_operacion',
      hora: null,
      diferenciaUSD: 0,
      diferenciaBs: 0,
      declaradoUSD: 0,
      declaradoBs: 0,
      esperadoUSD: efectivoUSD,
      esperadoBs: efectivoBs
    };

    if (arqHoy || (ultimoTurno && ultimoTurno.estado === 'cerrado')) {
      const dec = arqHoy?.declaracion || ultimoTurno?.declaracion || {};
      const decUsd = parseFloat(dec.efectivo_usd) || 0;
      const decBs = parseFloat(dec.efectivo_bs) || 0;
      const difUsd = decUsd - efectivoUSD;
      const difBs = decBs - efectivoBs;
      let est = 'cuadrado';
      if (difUsd < -0.05 || difBs < -5) est = 'faltante';
      else if (difUsd > 0.05 || difBs > 5) est = 'sobrante';

      cierreHoyInfo = {
        cerrado: true,
        estado: est,
        hora: arqHoy?.hora || (ultimoTurno?.fin ? ultimoTurno.fin.substring(11, 16) : 'Cerrado'),
        diferenciaUSD: difUsd,
        diferenciaBs: difBs,
        declaradoUSD: decUsd,
        declaradoBs: decBs,
        esperadoUSD: efectivoUSD,
        esperadoBs: efectivoBs,
        observaciones: arqHoy?.observaciones || ultimoTurno?.observaciones || ''
      };
    }

    // 💰 Resumen ultraligero de Caja Chica en tiempo real (solo lectura del store, sin alterar su flujo)
    let cajaChicaHoyInfo = null;
    try {
      const ccHoy = (typeof store.getCajaChica === 'function') ? store.getCajaChica(hoyLocalStr) : null;
      const allCfgs = store.getAll('configuracion') || [];
      let arrastre = null;
      const ccPrevias = allCfgs
        .filter(c => c && typeof c.id === 'string' && c.id.startsWith('caja_chica_') && c.id.slice(11) < hoyLocalStr && c.value)
        .sort((a, b) => b.id.localeCompare(a.id));
      for (const prevEntry of ccPrevias) {
        const pv = prevEntry.value;
        if (!pv) continue;
        const fPrev = prevEntry.id.slice(11);
        const pRet = Array.isArray(pv.retiros) ? pv.retiros : [];
        const pRetUSD = pRet.filter(rt => rt && rt.moneda !== 'Bs').reduce((s, rt) => s + (parseFloat(rt.monto) || 0), 0);
        const pRetBs = pRet.filter(rt => rt && rt.moneda === 'Bs').reduce((s, rt) => s + (parseFloat(rt.monto) || 0), 0);
        if (pv.cierre) {
          let postUSD = 0;
          let postBs = 0;
          const cierreTs = pv.cierre.updatedAt ? new Date(pv.cierre.updatedAt).getTime() : 0;
          if (cierreTs > 0) {
            pRet.forEach(rt => {
              const rTs = rt && rt.createdAt ? new Date(rt.createdAt).getTime() : 0;
              if (rTs > cierreTs) {
                if (rt.moneda === 'Bs') postBs += (parseFloat(rt.monto) || 0);
                else postUSD += (parseFloat(rt.monto) || 0);
              }
            });
          }
          arrastre = {
            fecha: fPrev,
            usd: Math.round(((parseFloat(pv.cierre.montoUSD) || 0) - postUSD) * 100) / 100,
            bs: Math.round(((parseFloat(pv.cierre.montoBs) || 0) - postBs) * 100) / 100
          };
          break;
        } else if (pv.inicio || pRet.length > 0) {
          arrastre = {
            fecha: fPrev,
            usd: Math.round(((parseFloat(pv.inicio?.montoUSD) || 0) - pRetUSD) * 100) / 100,
            bs: Math.round(((parseFloat(pv.inicio?.montoBs) || 0) - pRetBs) * 100) / 100
          };
          break;
        }
      }

      const retirosHoy = Array.isArray(ccHoy?.retiros) ? ccHoy.retiros : [];
      const totalRetirosUSD = retirosHoy.filter(rt => rt && rt.moneda !== 'Bs').reduce((s, rt) => s + (parseFloat(rt.monto) || 0), 0);
      const totalRetirosBs = retirosHoy.filter(rt => rt && rt.moneda === 'Bs').reduce((s, rt) => s + (parseFloat(rt.monto) || 0), 0);
      const tieneInicioHoy = Boolean(ccHoy?.inicio);
      const tieneCierreHoy = Boolean(ccHoy?.cierre);
      const baseUSD = tieneInicioHoy ? (parseFloat(ccHoy.inicio.montoUSD) || 0) : (arrastre ? arrastre.usd : 0);
      const baseBs = tieneInicioHoy ? (parseFloat(ccHoy.inicio.montoBs) || 0) : (arrastre ? arrastre.bs : 0);

      let saldoActualUSD = 0;
      let saldoActualBs = 0;
      let estadoCC = 'sin_registro';

      if (tieneCierreHoy) {
        let retirosPostCierreUSD = 0;
        let retirosPostCierreBs = 0;
        const cierreTs = ccHoy.cierre.updatedAt ? new Date(ccHoy.cierre.updatedAt).getTime() : 0;
        if (cierreTs > 0) {
          retirosHoy.forEach(rt => {
            const rTs = rt && rt.createdAt ? new Date(rt.createdAt).getTime() : 0;
            if (rTs > cierreTs) {
              if (rt.moneda === 'Bs') retirosPostCierreBs += (parseFloat(rt.monto) || 0);
              else retirosPostCierreUSD += (parseFloat(rt.monto) || 0);
            }
          });
        }
        saldoActualUSD = Math.round(((parseFloat(ccHoy.cierre.montoUSD) || 0) - retirosPostCierreUSD) * 100) / 100;
        saldoActualBs = Math.round(((parseFloat(ccHoy.cierre.montoBs) || 0) - retirosPostCierreBs) * 100) / 100;
        estadoCC = 'cerrada';
      } else {
        saldoActualUSD = Math.round((baseUSD + efectivoUSD - totalRetirosUSD) * 100) / 100;
        saldoActualBs = Math.round((baseBs + efectivoBs - totalRetirosBs) * 100) / 100;
        estadoCC = tieneInicioHoy
          ? 'abierta'
          : (arrastre ? 'arrastre' : ((efectivoUSD > 0 || efectivoBs > 0 || retirosHoy.length > 0) ? 'abierta' : 'sin_registro'));
      }

      cajaChicaHoyInfo = {
        fecha: hoyLocalStr,
        estado: estadoCC,
        saldoActualUSD,
        saldoActualBs,
        baseUSD: Math.round(baseUSD * 100) / 100,
        baseBs: Math.round(baseBs * 100) / 100,
        origenBase: tieneInicioHoy ? 'inicio_hoy' : (arrastre ? 'arrastre' : 'cero'),
        fechaArrastre: (!tieneInicioHoy && arrastre) ? arrastre.fecha : null,
        efectivoHoyUSD: Math.round(efectivoUSD * 100) / 100,
        efectivoHoyBs: Math.round(efectivoBs * 100) / 100,
        totalRetirosUSD: Math.round(totalRetirosUSD * 100) / 100,
        totalRetirosBs: Math.round(totalRetirosBs * 100) / 100,
        inicio: ccHoy?.inicio ? { montoUSD: ccHoy.inicio.montoUSD || 0, montoBs: ccHoy.inicio.montoBs || 0, hora: ccHoy.inicio.hora || '', nota: ccHoy.inicio.nota || '' } : null,
        cierre: ccHoy?.cierre ? { montoUSD: ccHoy.cierre.montoUSD || 0, montoBs: ccHoy.cierre.montoBs || 0, hora: ccHoy.cierre.hora || '', nota: ccHoy.cierre.nota || '', updatedAt: ccHoy.cierre.updatedAt || '' } : null,
        retiros: retirosHoy.slice(-20).map(rt => ({
          id: rt.id,
          hora: rt.hora || '',
          fecha: rt.fecha || hoyLocalStr,
          monto: parseFloat(rt.monto) || 0,
          moneda: rt.moneda === 'Bs' ? 'Bs' : 'USD',
          responsable: rt.responsable || '',
          motivo: rt.motivo || ''
        }))
      };
    } catch (ccErr) {
      console.warn('[CloudSync] Error calculando resumen de caja chica:', ccErr);
    }

    const payload = {
      empresa_email: email,
      nombre_empresa: empresaNombre,
      ultima_actualizacion: new Date().toISOString(),
      historial_reciente: arqueosLocales.slice(-10),
      resumen_hoy: {
        totalUSD,
        totalBs,
        totalFacturadoUSD,
        cobrosCreditoUSD,
        botellones,
        litros,
        numVentas: ventasHoy.length,
        efectivoUSD,
        efectivoBs,
        efectivoBsUSD,
        pagoMovil,
        pagoMovilBs,
        punto,
        puntoBs,
        transferencia,
        credito,
        litrosMermasHoy,
        desglose_metodos: desgloseMetodos,
        cierre: cierreHoyInfo,
        caja_chica: cajaChicaHoyInfo,
        rol_activo: (typeof store.getUserRole === 'function') ? store.getUserRole() : (sessionStorage.getItem('userRole') || 'operario'),
        ack_catalogo_ts: parseInt(localStorage.getItem('ultimo_catalogo_remoto_ts') || '0') || 0,
        ack_stock_ts: parseInt(localStorage.getItem('ultimo_ajuste_stock_aplicado') || '0') || 0,
        ack_tanque_ts: parseInt(localStorage.getItem('ultimo_ajuste_tanque_aplicado') || '0') || 0,
        semana: {
          totalUSD: totalSemanaUSD,
          cantidadVentas: ventasSemana.length,
          botellones: botellonesSemana,
          litros: litrosSemana,
          inicioISO: mondayISO
        }
      },
      nivel_tanque: {
        litros: inventario.litros || 0,
        capacidadTanque: inventario.capacidadTanque || 30000,
        nivelPct,
        mantenimientoFiltros: store.getConfig('mantenimientoFiltros', null)
      },
      stock_productos: prodsFisicos,
      ultimos_movimientos: ultimosMovs,
      analisis_mes: {
        totalMesUSD,
        totalMesBs,
        totalBotellonesMes,
        productosMasVendidos,
        ventasPorDia,
        maxDia,
        maxMonto
      }
    };

    if (shouldIncludeFullBackup && respaldoObj) {
      const hasContent = (respaldoObj.ventas && respaldoObj.ventas.length > 0) || (respaldoObj.clientes && respaldoObj.clientes.length > 0);
      if (hasContent || isManual) {
        payload.respaldo_completo = respaldoObj;
      }
    }

    const syncRpc = await _callCloudRpc('rpc_pos_sync_cloud', {
      p_email: email,
      p_device_id: deviceId,
      p_payload: payload
    });

    if (syncRpc.ok && syncRpc.data && syncRpc.data.ok) {
      if (payload.respaldo_completo) {
        localStorage.setItem('waterapp_last_full_backup_time', String(Date.now()));
      }
      // ⏰ Blindaje de reloj: verificar desfase horario del computador contra el servidor
      const serverDateHeader = syncRpc.data.server_time || syncRpc.dateHeader;
      if (serverDateHeader) {
        verificarDesfaseRelojPC(serverDateHeader);
      }
      console.log(`[CloudSync] ✅ Sincronización exitosa (${payload.respaldo_completo ? 'Completa 📦' : 'Ultraligera ⚡'}):`, payload.ultima_actualizacion);
      return true;
    } else {
      console.warn('[CloudSync] Error en respuesta de Supabase:', syncRpc.errorText || syncRpc.data?.error || 'Unauthorized');
      return false;
    }
  } catch (e) {
    console.error('[CloudSync] Sincronización en segundo plano falló:', e);
    return false;
  }
}

/**
 * Consulta la copia de seguridad de una cuenta en Supabase.
 */
export async function getCloudBackup(emailParam = null) {
  try {
    let email = emailParam;
    if (!email) {
      const licenciaLocal = localStorage.getItem('licencia_usuario');
      if (!licenciaLocal) return null;
      email = JSON.parse(licenciaLocal).email;
    }
    if (!email) return null;

    const deviceId = localStorage.getItem('waterapp_device_uuid') || '';
    const rpcRes = await _callCloudRpc('rpc_pos_get_cloud_backup', {
      p_email: email,
      p_device_id: deviceId
    });
    if (!rpcRes.ok || !rpcRes.data || !rpcRes.data.ok || !rpcRes.data.data) return null;

    const remote = rpcRes.data.data;
    const backup = remote.respaldo_completo;
    if (!backup) return null;

    const clientesCount = Array.isArray(backup.clientes) ? backup.clientes.length : 0;
    const ventasCount = Array.isArray(backup.ventas) ? backup.ventas.length : 0;
    const prodsCfg = backup.configuracion?.find(c => c.id === 'tiposBotellon');
    const productosCount = prodsCfg && Array.isArray(prodsCfg.value) ? prodsCfg.value.length : 0;

    return {
      email,
      nombreEmpresa: remote.nombre_empresa || 'Tu Empresa',
      ultimaActualizacion: remote.ultima_actualizacion,
      nivelTanque: remote.nivel_tanque,
      clientesCount,
      ventasCount,
      productosCount,
      backup
    };
  } catch (e) {
    console.error('[CloudSync] Error al consultar respaldo de la nube:', e);
    return null;
  }
}

/**
 * Restaura toda la base de datos (clientes, inventario, ventas, etc.) desde la nube.
 */
export async function restoreFromCloud(emailParam = null) {
  try {
    const backupInfo = await getCloudBackup(emailParam);
    if (!backupInfo || !backupInfo.backup) {
      return { success: false, message: 'No se encontró una copia de seguridad en la nube para esta cuenta.' };
    }

    if (!store.db) {
      await store.init();
    }

    const ok = await store.importData(backupInfo.backup);
    if (!ok) {
      return { success: false, message: 'Error al procesar el archivo de respaldo.' };
    }

    // Restaurar nivel de tanque y mantenimiento de filtros si están disponibles
    if (backupInfo.nivelTanque && backupInfo.nivelTanque.litros !== undefined) {
      store.setConfig('inventario', backupInfo.nivelTanque);
    }
    if (backupInfo.nivelTanque && backupInfo.nivelTanque.mantenimientoFiltros) {
      store.setConfig('mantenimientoFiltros', backupInfo.nivelTanque.mantenimientoFiltros);
    }

    console.log('[CloudSync] ✅ Respaldo restaurado desde la nube exitosamente:', backupInfo);
    return {
      success: true,
      email: backupInfo.email,
      nombreEmpresa: backupInfo.nombreEmpresa,
      clientesCount: backupInfo.clientesCount,
      ventasCount: backupInfo.ventasCount,
      productosCount: backupInfo.productosCount,
      ultimaActualizacion: backupInfo.ultimaActualizacion
    };
  } catch (e) {
    console.error('[CloudSync] Error al restaurar desde la nube:', e);
    return { success: false, message: e.message || 'Error inesperado al restaurar.' };
  }
}

/**
 * Disparador para respaldo manual inmediato desde la interfaz.
 */
export async function backupToCloudNow() {
  const ok = await syncToCloud(true);
  const clientes = store.getAll('clientes') || [];
  const ventas = store.getAll('ventas') || [];
  const tipos = store.getConfig('tiposBotellon') || [];
  return {
    success: ok,
    clientesCount: clientes.length,
    ventasCount: ventas.length,
    productosCount: tipos.length,
    fecha: new Date().toISOString()
  };
}

/**
 * ⏰ Blindaje de reloj de la PC contra hora del servidor Supabase tras cortes de luz.
 */
export function verificarDesfaseRelojPC(serverDateStr) {
  try {
    const serverTime = new Date(serverDateStr).getTime();
    const localTime = Date.now();
    const diffMin = Math.round((localTime - serverTime) / (1000 * 60));
    const bannerId = 'banner-desfase-reloj';
    let banner = document.getElementById(bannerId);

    if (Math.abs(diffMin) >= 15) {
      console.warn(`[CloudSync] ⏰ Reloj de la PC desfasado por ${diffMin} minutos.`);
      if (!banner && typeof document !== 'undefined') {
        banner = document.createElement('div');
        banner.id = bannerId;
        banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#DC2626;color:white;padding:10px 16px;display:flex;align-items:center;justify-content:space-between;font-size:13px;font-weight:600;box-shadow:0 2px 10px rgba(0,0,0,0.3);';
        banner.innerHTML = `
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="font-size:18px;">⏰</span>
            <span>
              <strong>Atención:</strong> La hora de este computador está desfasada por ${Math.abs(diffMin)} minutos respecto a la hora oficial de internet (posible corte de luz reciente). Por favor ajusta la hora de Windows para que las ventas no se registren con fecha u hora incorrecta.
            </span>
          </div>
          <button style="background:rgba(255,255,255,0.2);border:none;color:white;border-radius:4px;padding:4px 8px;cursor:pointer;font-size:12px;margin-left:10px;" onclick="this.parentElement.remove()">✕ Cerrar</button>
        `;
        document.body.prepend(banner);
      }
    } else if (banner) {
      banner.remove();
    }
  } catch (e) {
    console.warn('[CloudSync] Error verificando desfase horario:', e);
  }
}

// Exponer globalmente
if (typeof window !== 'undefined') {
  window.syncToCloud = syncToCloud;
  window.getCloudBackup = getCloudBackup;
  window.restoreFromCloud = restoreFromCloud;
  window.backupToCloudNow = backupToCloudNow;
  window.verificarDesfaseRelojPC = verificarDesfaseRelojPC;
}
