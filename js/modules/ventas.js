import { openClienteModal, openAbonoClienteDirecto } from './clientes.js';
// ============================================
// Tu Empresa - Ventas Module
// ============================================

import { store } from '../store.js';
import { Utils } from '../utils.js';
import { openModal, closeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { syncToCloud } from '../cloud-sync.js';
import { openCisternaModal, openMantenimientoFiltrosModal } from './inventario.js';
import {
  esCuentaRefillH2O,
  getEmailLicenciaActiva,
  getMetasRefillConfigLocal,
  cargarMetasRefillDesdeNube,
  getRangoSemanaLunSab,
  calcularVentaRealSemana,
  evaluarProgresoMetasSede
} from '../refill-metas.js';

export function renderVentas(container, showFichas = true) {
  const isOp = store.isOperario();
  const shouldShowFichas = showFichas && !isOp;
  // La columna Acciones solo se muestra en la vista dedicada de Historial (/ventas) para Administrador
  // En Punto de Venta (Inicio, showFichas = false) NO se muestra la columna Acciones
  const showAccionesCol = !isOp && showFichas;

  const todasVentas = store.getAll('ventas');
  const countPendientes = todasVentas.filter(v => v.estadoEntrega === 'pendiente').length;

  container.innerHTML = `
    <div class="page-header" style="margin-bottom: 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
      <div>
        <h1 class="page-title" style="margin-bottom: 2px;">Historial de Ventas</h1>
        <p class="page-subtitle" style="margin-bottom: 0;">Registro de todas las operaciones y cobros</p>
      </div>

      <div class="flex items-center gap-sm" style="flex-wrap: wrap;">
        <div id="slot-banner-pendientes"></div>

        <input type="date" class="form-control" id="filter-fecha" style="width:138px; height:38px; padding: 4px 8px; font-size: 13px;" value="${Utils.todayISO()}"/>
        <input type="text" class="form-control" id="search-ventas" placeholder="Buscar por cliente..." style="width:180px; height:38px; padding: 4px 8px; font-size: 13px;"/>
        <select class="form-control" id="filter-tipo-venta" style="width:145px; height:38px; padding: 4px 8px; font-size: 13px;">
          <option value="">Todos los tipos</option>
          <option value="contado">Contado</option>
          <option value="credito">Crédito</option>
          <option value="abono">💵 Abonos / Cobros</option>
          <option value="convenio">🤝 Convenio</option>
          <option value="garantia">🔄 Garantía</option>
          <option value="cortesia">🎁 Cortesía</option>
        </select>
      </div>
    </div>

    ${shouldShowFichas ? '<!-- Fichas de Totales por Método de Pago --><div id="ventas-totales-fichas" style="margin-bottom: 20px;"></div>' : ''}

    <!-- Barra Progresiva de Metas Semanales (Exclusiva Refill H2O) -->
    <div id="refill-metas-progress-slot"></div>

    <!-- Table -->
    <div class="card">
      <div class="table-container">
        <table class="table">
          <thead>
            <tr>
              <th>Fecha/Hora</th>
              <th>Cliente</th>
              <th>Detalles</th>
              <th>Total</th>
              <th>Tipo</th>
              <th>Pago</th>
              <th>Entrega</th>
              ${showAccionesCol ? '<th>Acciones</th>' : ''}
            </tr>
          </thead>
          <tbody id="ventas-tbody"></tbody>
        </table>
      </div>
      <div id="ventas-empty"></div>
    </div>
  `;

  renderVentasTable();
  if (esCuentaRefillH2O(getEmailLicenciaActiva())) {
    cargarMetasRefillDesdeNube(store, false).then(() => renderRefillMetasProgressBar()).catch(() => {});
  }

  container.querySelector('#filter-fecha').addEventListener('change', renderVentasTable);
  container.querySelector('#search-ventas').addEventListener('input', Utils.debounce(renderVentasTable, 200));
  container.querySelector('#filter-tipo-venta').addEventListener('change', renderVentasTable);
}

export function actualizarIndicadoresPendientesGlobal() {
  const todasVentas = store.getAll('ventas') || [];
  const pendientes = todasVentas.filter(v => v.estadoEntrega === 'pendiente');
  const count = pendientes.length;

  // 1. Actualizar botón en el header del POS si está montado
  const btnPOS = document.getElementById('btn-pendientes-pv');
  const slotPOS = document.getElementById('slot-pendientes-pv');
  if (slotPOS) {
    if (count > 0) {
      slotPOS.innerHTML = `
        <button type="button" id="btn-pendientes-pv" class="btn" style="height: 42px; padding: 0 10px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border-radius: 8px; font-weight: 700; background: #FEF3C7; border: 1.5px solid #F59E0B; color: #92400E; cursor: pointer; box-shadow: 0 1px 2px rgba(245,158,11,0.2);" title="Tienes ${count} pedido(s) pendiente(s) de entrega física. Clic para ver y confirmar">
          <span style="font-size: 18px; line-height: 1;">⏳</span>
          <span style="font-size: 12.5px; font-weight: 800; background: #D97706; color: white; padding: 1px 6px; border-radius: 10px;">${count}</span>
        </button>
      `;
      const newBtn = slotPOS.querySelector('#btn-pendientes-pv');
      if (newBtn) {
        newBtn.addEventListener('click', () => {
          openModalPedidosPendientes(() => {
            actualizarIndicadoresPendientesGlobal();
            if (typeof renderVentasTable === 'function') renderVentasTable();
          });
        });
      }
    } else {
      slotPOS.innerHTML = '';
    }
  } else if (btnPOS) {
    if (count > 0) {
      btnPOS.style.display = 'inline-flex';
      const badge = btnPOS.querySelector('span:nth-child(2)');
      if (badge) badge.textContent = count;
    } else {
      btnPOS.style.display = 'none';
    }
  }

  // 2. Actualizar botón en Historial de Ventas si está montado
  const slotVentas = document.getElementById('slot-banner-pendientes');
  if (slotVentas) {
    if (count > 0) {
      slotVentas.innerHTML = `
        <button type="button" id="btn-banner-pendientes" class="btn" style="background: #FEF3C7; border: 1.5px solid #F59E0B; color: #92400E; font-weight: 700; height: 38px; padding: 0 12px; border-radius: 8px; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; box-shadow: 0 1px 3px rgba(245,158,11,0.2);" title="Ver todos los pedidos pendientes de entrega">
          <span style="font-size: 15px;">⏳</span>
          <span>${count} ${count === 1 ? 'Pendiente' : 'Pendientes'}</span>
          <span class="badge" style="background: #F59E0B; color: white; padding: 1px 6px; font-size: 11px; border-radius: 10px;">Ver todos</span>
        </button>
      `;
      const btnBanner = slotVentas.querySelector('#btn-banner-pendientes');
      if (btnBanner) {
        btnBanner.addEventListener('click', () => {
          openModalPedidosPendientes(() => {
            actualizarIndicadoresPendientesGlobal();
            if (typeof renderVentasTable === 'function') renderVentasTable();
          });
        });
      }
    } else {
      slotVentas.innerHTML = '';
    }
  }
}

function renderVentasTable() {
  const tbody = document.getElementById('ventas-tbody');
  const emptyDiv = document.getElementById('ventas-empty');
  const fichasContainer = document.getElementById('ventas-totales-fichas');
  const isOp = store.isOperario();
  // showAcciones sólo si NO es operario y si estamos en la ventana de Ventas (fichasContainer existe)
  const showAcciones = !isOp && !!fichasContainer;
  if (!tbody) return;

  let rawVentas = store.getAll('ventas').map(v => ({ ...v, esAbono: false }));
  let rawAbonos = store.getAll('abonos').map(a => ({
    id: a.id,
    clienteId: a.clienteId,
    ventaId: a.ventaId || null,
    fecha: a.fecha,
    total: parseFloat(a.monto) || 0,
    tipo: 'abono',
    metodo: a.metodo || 'efectivo_usd',
    referencia: a.referencia || '',
    telefono: a.telefono || '',
    esAbono: true,
    estadoEntrega: 'no_aplica',
    detalles: []
  }));

  let items = [...rawVentas, ...rawAbonos].sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

  // Filters
  const fecha = document.getElementById('filter-fecha')?.value;
  const search = (document.getElementById('search-ventas')?.value || '').toLowerCase();
  const tipo = document.getElementById('filter-tipo-venta')?.value;

  if (fecha) {
    const dayStart = new Date(fecha + 'T00:00:00');
    const dayEnd = new Date(fecha + 'T23:59:59');
    items = items.filter(v => {
      const d = new Date(v.fecha);
      return d >= dayStart && d <= dayEnd;
    });
  }

  if (search) {
    items = items.filter(v => {
      const cliente = store.getById('clientes', v.clienteId);
      const nombre = cliente ? cliente.nombre.toLowerCase() : 'general';
      if (nombre.includes(search)) return true;
      if (v.referencia && String(v.referencia).toLowerCase().includes(search)) return true;
      if (v.telefono && String(v.telefono).toLowerCase().includes(search)) return true;
      if (v.pagos && Array.isArray(v.pagos)) {
        return v.pagos.some(p => 
          (p.referencia && String(p.referencia).toLowerCase().includes(search)) ||
          (p.telefono && String(p.telefono).toLowerCase().includes(search))
        );
      }
      return false;
    });
  }

  if (tipo) {
    items = items.filter(v => v.tipo === tipo);
  }

  // Cálculo de totales por método de pago para las fichas
  const currentTasa = store.getConfig('tasaCambio') || 40.00;
  const totales = {
    efectivo_usd: 0,
    efectivo_bs: 0,
    punto: 0,
    pago_movil: 0,
    transferencia: 0,
    credito: 0,
    totalUSD: 0,
    totalBs: 0
  };

  // Sumar cobros de ventas y abonos de la fecha filtrada
  const dayStartGlobal = fecha ? new Date(fecha + 'T00:00:00') : null;
  const dayEndGlobal = fecha ? new Date(fecha + 'T23:59:59') : null;
  const matchFecha = (itemFecha) => {
    if (!fecha) return true;
    const d = new Date(itemFecha);
    return d >= dayStartGlobal && d <= dayEndGlobal;
  };

  rawVentas.filter(v => matchFecha(v.fecha)).forEach(v => {
    const tasa = v.tasa || currentTasa;
    const isSinCobro = (v.tipo === 'convenio' || v.tipo === 'garantia' || v.tipo === 'cortesia');
    if (!isSinCobro) {
      totales.totalUSD += (v.total || 0);
      totales.totalBs += (v.total || 0) * tasa;
    }

    if (v.tipo === 'credito') {
      totales.credito += (v.total || 0);
    } else if (!isSinCobro && v.pagos && Array.isArray(v.pagos)) {
      v.pagos.forEach(p => {
        const metodoKey = p.metodo;
        const montoUSD = parseFloat(p.monto) || 0;
        if (totales.hasOwnProperty(metodoKey)) {
          totales[metodoKey] += montoUSD;
        }
      });
    }
  });

  // Agregar los abonos cobrados en las fichas de caja
  rawAbonos.filter(a => matchFecha(a.fecha)).forEach(a => {
    const metodoKey = a.metodo;
    const montoUSD = a.total || 0;
    if (totales.hasOwnProperty(metodoKey)) {
      totales[metodoKey] += montoUSD;
    }
  });

  // Cálculo de propinas de la fecha
  let propinasFecha = store.getAll('propinas');
  if (fecha) {
    const dayStart = new Date(fecha + 'T00:00:00');
    const dayEnd = new Date(fecha + 'T23:59:59');
    propinasFecha = propinasFecha.filter(p => {
      const d = new Date(p.fecha);
      return d >= dayStart && d <= dayEnd;
    });
  } else {
    const today = Utils.todayISO();
    propinasFecha = propinasFecha.filter(p => p.fecha && p.fecha.startsWith(today));
  }

  const totalesPropinas = {
    cantidad: propinasFecha.length,
    usd: 0,
    bs: 0
  };

  propinasFecha.forEach(p => {
    const tasa = p.tasa || currentTasa;
    let mUSD = 0;
    let mBs = 0;
    if (p.moneda === 'Bs' || p.moneda === 'VES') {
      mBs = parseFloat(p.monto) || 0;
      mUSD = tasa > 0 ? mBs / tasa : 0;
    } else {
      mUSD = parseFloat(p.monto) || 0;
      mBs = mUSD * tasa;
    }
    totalesPropinas.usd += mUSD;
    totalesPropinas.bs += mBs;
  });

  if (fichasContainer && !isOp) {
    fichasContainer.style.display = 'block';
    fichasContainer.innerHTML = `
      <div style="display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 6px; overflow-x: auto; padding-bottom: 2px;">
        <!-- Ficha Efectivo USD -->
        <div class="metric-card" style="padding: 8px 10px; border-radius: 6px; border-left: 3px solid #10B981; background: var(--color-surface); box-shadow: 0 1px 2px rgba(0,0,0,0.04); min-width: 100px;">
          <div class="metric-label" style="font-size: 10px; font-weight: 600; color: #065F46; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            💵 Efectivo $
          </div>
          <div class="metric-value" style="font-size: 13px; font-weight: 700; color: #10B981; margin: 2px 0 0 0; white-space: nowrap;">
            ${Utils.formatCurrency(totales.efectivo_usd)}
          </div>
          <div style="font-size: 8.5px; color: var(--color-text-secondary); margin-top: 1px; white-space: nowrap;">
            En caja USD
          </div>
        </div>

        <!-- Ficha Efectivo Bs -->
        <div class="metric-card" style="padding: 8px 10px; border-radius: 6px; border-left: 3px solid #3B82F6; background: var(--color-surface); box-shadow: 0 1px 2px rgba(0,0,0,0.04); min-width: 100px;">
          <div class="metric-label" style="font-size: 10px; font-weight: 600; color: #1E40AF; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            💴 Efectivo Bs
          </div>
          <div class="metric-value" style="font-size: 13px; font-weight: 700; color: #2563EB; margin: 2px 0 0 0; white-space: nowrap;">
            Bs ${Utils.formatNumber(totales.efectivo_bs * currentTasa, true)}
          </div>
          <div style="font-size: 8.5px; color: var(--color-text-secondary); margin-top: 1px; white-space: nowrap;">
            ≈ ${Utils.formatCurrency(totales.efectivo_bs)}
          </div>
        </div>

        <!-- Ficha Pago Móvil -->
        <div class="metric-card" style="padding: 8px 10px; border-radius: 6px; border-left: 3px solid #8B5CF6; background: var(--color-surface); box-shadow: 0 1px 2px rgba(0,0,0,0.04); min-width: 100px;">
          <div class="metric-label" style="font-size: 10px; font-weight: 600; color: #5B21B6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            📱 Pago Móvil
          </div>
          <div class="metric-value" style="font-size: 13px; font-weight: 700; color: #7C3AED; margin: 2px 0 0 0; white-space: nowrap;">
            Bs ${Utils.formatNumber(totales.pago_movil * currentTasa, true)}
          </div>
          <div style="font-size: 8.5px; color: var(--color-text-secondary); margin-top: 1px; white-space: nowrap;">
            ≈ ${Utils.formatCurrency(totales.pago_movil)}
          </div>
        </div>

        <!-- Ficha Punto de Venta -->
        <div class="metric-card" style="padding: 8px 10px; border-radius: 6px; border-left: 3px solid #06B6D4; background: var(--color-surface); box-shadow: 0 1px 2px rgba(0,0,0,0.04); min-width: 100px;">
          <div class="metric-label" style="font-size: 10px; font-weight: 600; color: #155E75; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            💳 Punto Venta
          </div>
          <div class="metric-value" style="font-size: 13px; font-weight: 700; color: #0891B2; margin: 2px 0 0 0; white-space: nowrap;">
            Bs ${Utils.formatNumber(totales.punto * currentTasa, true)}
          </div>
          <div style="font-size: 8.5px; color: var(--color-text-secondary); margin-top: 1px; white-space: nowrap;">
            ≈ ${Utils.formatCurrency(totales.punto)}
          </div>
        </div>

        <!-- Ficha Transferencia -->
        <div class="metric-card" style="padding: 8px 10px; border-radius: 6px; border-left: 3px solid #F59E0B; background: var(--color-surface); box-shadow: 0 1px 2px rgba(0,0,0,0.04); min-width: 100px;">
          <div class="metric-label" style="font-size: 10px; font-weight: 600; color: #92400E; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            🏦 Transf.
          </div>
          <div class="metric-value" style="font-size: 13px; font-weight: 700; color: #D97706; margin: 2px 0 0 0; white-space: nowrap;">
            Bs ${Utils.formatNumber(totales.transferencia * currentTasa, true)}
          </div>
          <div style="font-size: 8.5px; color: var(--color-text-secondary); margin-top: 1px; white-space: nowrap;">
            ≈ ${Utils.formatCurrency(totales.transferencia)}
          </div>
        </div>

        <!-- Ficha A Crédito -->
        <div class="metric-card" style="padding: 8px 10px; border-radius: 6px; border-left: 3px solid #EF4444; background: var(--color-surface); box-shadow: 0 1px 2px rgba(0,0,0,0.04); min-width: 100px;">
          <div class="metric-label" style="font-size: 10px; font-weight: 600; color: #991B1B; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            📋 A Crédito
          </div>
          <div class="metric-value" style="font-size: 13px; font-weight: 700; color: #DC2626; margin: 2px 0 0 0; white-space: nowrap;">
            ${Utils.formatCurrency(totales.credito)}
          </div>
          <div style="font-size: 8.5px; color: var(--color-text-secondary); margin-top: 1px; white-space: nowrap;">
            ${rawVentas.filter(v => matchFecha(v.fecha) && v.tipo === 'credito').length} operaciones
          </div>
        </div>

        <!-- Ficha Propinas del Día -->
        <div class="metric-card" id="btn-ver-propinas-fichas" style="padding: 8px 10px; border-radius: 6px; border-left: 3px solid #F59E0B; background: #FFFBEB; box-shadow: 0 1px 2px rgba(0,0,0,0.04); min-width: 105px; cursor: pointer;" title="Haz clic para ver la lista de propinas y vouchers de esta fecha">
          <div class="metric-label" style="font-size: 10px; font-weight: 700; color: #92400E; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            🎁 Propinas
          </div>
          <div class="metric-value" style="font-size: 13px; font-weight: 800; color: #B45309; margin: 2px 0 0 0; white-space: nowrap;">
            Bs ${Utils.formatNumber(totalesPropinas.bs, true)}
          </div>
          <div style="font-size: 8.5px; color: #92400E; margin-top: 1px; white-space: nowrap; font-weight: 600;">
            ≈ ${Utils.formatCurrency(totalesPropinas.usd)} (${totalesPropinas.cantidad}) 🔍
          </div>
        </div>

        <!-- Ficha Total Facturado -->
        <div class="metric-card accent" style="padding: 8px 10px; border-radius: 6px; background: var(--color-primary-900, #1B4332); color: #fff; box-shadow: 0 1px 3px rgba(0,0,0,0.08); min-width: 105px;">
          <div class="metric-label" style="font-size: 10px; font-weight: 600; color: rgba(255,255,255,0.85); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            💰 Total Facturado
          </div>
          <div class="metric-value" style="font-size: 13.5px; font-weight: 700; color: #fff; margin: 2px 0 0 0; white-space: nowrap;">
            ${Utils.formatCurrency(totales.totalUSD)}
          </div>
          <div style="font-size: 8.5px; color: rgba(255,255,255,0.8); margin-top: 1px; white-space: nowrap;">
            Bs ${Utils.formatNumber(totales.totalBs, true)} (${rawVentas.filter(v => matchFecha(v.fecha)).length})
          </div>
        </div>
      </div>
    `;

    const btnVerProps = fichasContainer.querySelector('#btn-ver-propinas-fichas');
    if (btnVerProps) {
      btnVerProps.addEventListener('click', () => {
        openModalDetallePropinas(fecha || Utils.todayISO(), () => renderVentasTable());
      });
    }
  }

  if (items.length === 0) {
    tbody.innerHTML = '';
    if (emptyDiv) emptyDiv.innerHTML = '<div class="empty-state"><span class="empty-state-icon">📋</span><span class="empty-state-text">No hay movimientos para esta fecha o filtros seleccionados</span></div>';
    return;
  }

  if (emptyDiv) emptyDiv.innerHTML = '';

  tbody.innerHTML = items.map(v => {
    const cliente = store.getById('clientes', v.clienteId);
    const nombre = cliente ? cliente.nombre : 'Cliente General';
    const allMetodos = store.getMetodosPago(false);

    const renderRefBadge = (ref, tel) => {
      const parts = [];
      if (ref && String(ref).trim()) {
        parts.push(`<span style="display:inline-flex; align-items:center; gap:3px;"><strong style="color:#1E40AF;">Ref:</strong> <span style="font-family:ui-monospace, monospace; font-weight:600; color:#0F172A;">${Utils.escapeHtml(String(ref).trim())}</span></span>`);
      }
      if (tel && String(tel).trim()) {
        parts.push(`<span style="display:inline-flex; align-items:center; gap:3px;"><strong style="color:#065F46;">📱</strong> <span style="font-family:ui-monospace, monospace; font-weight:600; color:#0F172A;">${Utils.escapeHtml(String(tel).trim())}</span></span>`);
      }
      if (parts.length === 0) return '';
      return `<div style="margin-top: 3px; display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; background: #F1F5F9; border: 1px solid #CBD5E1; border-radius: 4px; padding: 2px 7px; font-size: 11px; line-height: 1.2;">${parts.join('<span style="color:#94A3B8;">|</span>')}</div>`;
    };

    if (v.esAbono) {
      const metObj = allMetodos.find(m => m.id === v.metodo);
      const icon = metObj ? metObj.icon : '💵';
      const labelMetodo = metObj ? metObj.label : v.metodo;
      const refBadgeHTML = renderRefBadge(v.referencia, v.telefono);
      const pagosStr = `
        <div style="font-size: 0.85em; line-height: 1.3;">
          <div style="white-space: nowrap; display: flex; align-items: center; gap: 6px; color: var(--color-text-primary, #0F172A);">
            <span style="font-size: 14px;">${icon}</span>
            <span>${labelMetodo}: <b>${Utils.formatCurrency(v.total)}</b></span>
          </div>
          ${refBadgeHTML}
        </div>
      `;
      
      let detallesHTML = `<div style="font-size: 0.9em; color: var(--color-text-secondary);">Abono a cuenta / saldo a favor</div>`;
      if (v.ventaId) {
        const vAsoc = store.getById('ventas', v.ventaId);
        const totalVentaAsoc = vAsoc ? ` (Venta de ${Utils.formatCurrency(vAsoc.total)})` : '';
        detallesHTML = `<div style="font-size: 0.9em; font-weight: 600; color: #166534;">💰 Abono Inicial de Venta${totalVentaAsoc}</div>`;
      } else if (v.referencia && v.referencia.toLowerCase().includes('abono inicial')) {
        detallesHTML = `<div style="font-size: 0.9em; font-weight: 600; color: #166534;">💰 Abono Inicial vinculado a Venta a Crédito</div>`;
      }

      const totalDisplayHTML = `${Utils.formatCurrency(v.total)}`;
      const tipoBadgeHTML = `<span class="badge" style="background:#DCFCE7; color:#166534; border:1px solid #BBF7D0;">Abono</span>`;
      const entregaHTML = `<span class="badge" style="background: #F1F5F9; color: #64748B;">— No aplica —</span>`;

      return `
        <tr>
          <td>${Utils.formatDateTime(v.fecha)}</td>
          <td class="font-semibold">${Utils.escapeHtml(nombre)}</td>
          <td style="line-height: 1.2;">${detallesHTML}</td>
          <td class="font-semibold" style="line-height: 1.2;">${totalDisplayHTML}</td>
          <td>${tipoBadgeHTML}</td>
          <td>${pagosStr}</td>
          <td>${entregaHTML}</td>
          ${showAcciones ? `
            <td>
              <button class="btn btn-sm btn-secondary btn-delete-abono" data-id="${v.id}" data-monto="${v.total}" data-cliente="${Utils.escapeHtml(nombre)}" title="Anular Abono">🗑️</button>
            </td>
          ` : ''}
        </tr>
      `;
    }

    let pagosStr = '-';
    if (v.tipo === 'credito') {
      const sumaPagado = (v.pagos && Array.isArray(v.pagos)) ? v.pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0) : 0;
      if (sumaPagado > 0) {
        const restaCredito = Math.max(0, (v.total || 0) - sumaPagado);
        const pagosDesc = v.pagos.map(p => {
          const mObj = allMetodos.find(m => m.id === p.metodo);
          const icon = mObj ? mObj.icon : '💳';
          const label = mObj ? mObj.label : p.metodo;
          const refBadgeHTML = renderRefBadge(p.referencia, p.telefono);
          return `
            <div style="margin-bottom: 3px;">
              <div style="display: flex; align-items: center; gap: 6px; white-space: nowrap;">
                <span style="font-size: 13px;">${icon}</span>
                <span>${label}: <b>${Utils.formatCurrency(p.monto)}</b></span>
              </div>
              ${refBadgeHTML}
            </div>
          `;
        }).join('');
        pagosStr = `
          <div style="font-size: 0.85em; line-height: 1.35;">
            <div style="color: #166534; font-weight: 600;">
              ${pagosDesc}
              <div style="margin-top: 2px;"><span style="font-size: 10px; background: #DCFCE7; color: #15803D; padding: 1px 5px; border-radius: 4px; font-weight: 700;">Abonado Hoy</span></div>
            </div>
            <div style="color: #DC2626; font-weight: 700; margin-top: 3px;">📋 Resta a Crédito: ${Utils.formatCurrency(restaCredito)}</div>
          </div>
        `;
      } else {
        pagosStr = '<div style="font-size: 0.85em; white-space: nowrap; line-height: 1.2; display: flex; align-items: center; gap: 6px; color: var(--color-text-primary, #0F172A);"><span style="font-size: 14px;">📋</span> <span>A Crédito (100%)</span></div>';
      }
    } else if (v.tipo === 'convenio') {
      pagosStr = '<div style="font-size: 0.85em; white-space: nowrap; line-height: 1.2; display: flex; align-items: center; gap: 6px; color: var(--color-text-primary, #0F172A);"><span style="font-size: 14px;">🤝</span> <span>Convenio</span></div>';
    } else if (v.tipo === 'garantia') {
      pagosStr = '<div style="font-size: 0.85em; white-space: nowrap; line-height: 1.2; display: flex; align-items: center; gap: 6px; color: var(--color-text-primary, #0F172A);"><span style="font-size: 14px;">🔄</span> <span>Garantía</span></div>';
    } else if (v.tipo === 'cortesia') {
      pagosStr = '<div style="font-size: 0.85em; white-space: nowrap; line-height: 1.2; display: flex; align-items: center; gap: 6px; color: var(--color-text-primary, #0F172A);"><span style="font-size: 14px;">🎁</span> <span>Cortesía</span></div>';
    } else if (v.pagos && v.pagos.length > 0) {
      pagosStr = v.pagos.map(p => {
        const method = allMetodos.find(m => m.id === p.metodo);
        const icon = method ? method.icon : '';
        const name = method ? method.label : p.metodo;
        const refBadgeHTML = renderRefBadge(p.referencia, p.telefono);
        return `
          <div style="font-size: 0.85em; line-height: 1.3; margin-bottom: 4px;">
            <div style="display: flex; align-items: center; gap: 6px; color: var(--color-text-primary, #0F172A); white-space: nowrap;">
              <span style="font-size: 14px;">${icon}</span>
              <span>${name}: <b>${Utils.formatCurrency(p.monto)}</b></span>
            </div>
            ${refBadgeHTML}
          </div>
        `;
      }).join('');
    } else if (v.metodo) {
      const method = allMetodos.find(m => m.id === v.metodo);
      const icon = method ? method.icon : '';
      const name = method ? method.label : v.metodo;
      const refBadgeHTML = renderRefBadge(v.referencia, v.telefono);
      pagosStr = `
        <div style="font-size: 0.85em; line-height: 1.3;">
          <div style="display: flex; align-items: center; gap: 6px; color: var(--color-text-primary, #0F172A); white-space: nowrap;">
            <span style="font-size: 14px;">${icon}</span>
            <span>${name}: <b>${Utils.formatCurrency(v.total)}</b></span>
          </div>
          ${refBadgeHTML}
        </div>
      `;
    }

    // Generar detalles del producto
    let detallesHTML = '';
    const tipos = store.getConfig('tiposBotellon') || [];
    const isSinCobro = (v.tipo === 'convenio' || v.tipo === 'garantia' || v.tipo === 'cortesia');
    if (v.detalles && v.detalles.length > 0) {
      detallesHTML = v.detalles.map(d => {
        if (d.categoria === 'servicio') {
          const repNombre = v.repartidorNombre ? ` (${Utils.escapeHtml(v.repartidorNombre)})` : '';
          return `<div style="font-size: 0.9em; margin-bottom: 2px; font-weight: 600; color: #0284C7;">🛵 ${Utils.escapeHtml(d.nombre)}: ${Utils.formatCurrency(d.subtotal || d.precioUnitario)}${repNombre}</div>`;
        }
        const prod = tipos.find(t => t.id === d.tipoBotellonId);
        const prodName = prod ? prod.nombre : (d.nombre || 'Prod.');
        const isFree = isSinCobro || !!d.esCortesia || (d.subtotal === 0);
        const unitPrice = isFree ? '$0.00' : Utils.formatCurrency(d.precioUnitario);
        const cortesiaBadge = d.esCortesia ? '<span style="font-size:10px; color:#7C3AED; font-weight:bold;">(Cortesía)</span>' : '';
        return `<div style="font-size: 0.9em; margin-bottom: 2px;">${d.cantidad}x ${unitPrice} ${prodName} ${cortesiaBadge}</div>`;
      }).join('');
    } else if (v.delivery > 0 || (v.botellones === 0 && v.total > 0)) {
      const repNombre = v.repartidorNombre ? ` (${Utils.escapeHtml(v.repartidorNombre)})` : '';
      const tipoNombre = v.deliveryTipoNombre ? ` (${Utils.escapeHtml(v.deliveryTipoNombre)})` : '';
      detallesHTML = `<div style="font-size: 0.9em; font-weight: 600; color: #0284C7;">🛵 Servicio de Delivery${tipoNombre}: ${Utils.formatCurrency(v.delivery || v.total)}${repNombre}</div>`;
    } else {
      detallesHTML = `<div style="font-size: 0.9em;">${v.botellones || 0} botellones</div>`;
    }

    // Calcular/mostrar delivery adicional si no fue mostrado ya como servicio principal
    const tieneServicioDeliv = v.detalles && v.detalles.some(d => d.categoria === 'servicio');
    if (!tieneServicioDeliv && !(v.botellones === 0 && (v.delivery > 0 || v.total > 0))) {
      const sumaSubtotal = v.detalles ? v.detalles.reduce((acc, d) => acc + d.subtotal, 0) : v.total;
      const delivery = v.delivery !== undefined ? v.delivery : (v.total - sumaSubtotal > 0.01 ? v.total - sumaSubtotal : 0);
      
      if (delivery > 0 && !isSinCobro) {
        const repNombre = v.repartidorNombre ? ` (${Utils.escapeHtml(v.repartidorNombre)})` : '';
        const tipoNombre = v.deliveryTipoNombre ? ` (${Utils.escapeHtml(v.deliveryTipoNombre)})` : '';
        detallesHTML += `<div style="font-size: 0.85em; color: var(--color-text-secondary); margin-top: 2px;">+ Delivery${tipoNombre}: ${Utils.formatCurrency(delivery)}${repNombre}</div>`;
      }
    }

    const totalDisplayHTML = isSinCobro 
      ? '<span class="text-muted" style="font-weight:bold;">$0.00</span>' 
      : `${Utils.formatCurrency(v.total)}${v.tasa ? `<br><small style="font-size: 0.8em; color: var(--color-text-secondary);">Bs ${Utils.formatNumber(v.total * v.tasa, true)}</small>` : ''}`;

    const tipoBadgeHTML = v.tipo === 'credito' 
      ? ((v.pagos && Array.isArray(v.pagos) && v.pagos.some(p => p.monto > 0))
          ? '<span class="badge" style="background:#FEF3C7; color:#92400E; border:1px solid #F59E0B;" title="Venta a crédito con abono inicial">Crédito Parcial</span>'
          : '<span class="badge badge-warning">Crédito (100%)</span>')
      : v.tipo === 'convenio' 
        ? '<span class="badge badge-info">Convenio</span>'
        : v.tipo === 'garantia' 
          ? '<span class="badge" style="background:#FEE2E2; color:#991B1B; border:1px solid #FECACA;">Garantía</span>'
          : v.tipo === 'cortesia' 
            ? '<span class="badge" style="background:#EDE9FE; color:#5B21B6; border:1px solid #DDD6FE;">Cortesía</span>'
            : '<span class="badge badge-success">Contado</span>';

    return `
      <tr>
        <td>${Utils.formatDateTime(v.fecha)}</td>
        <td class="font-semibold">${Utils.escapeHtml(nombre)}</td>
        <td style="line-height: 1.2;">${detallesHTML}</td>
        <td class="font-semibold" style="line-height: 1.2;">${totalDisplayHTML}</td>
        <td>${tipoBadgeHTML}</td>
        <td>${pagosStr}</td>
        <td>
          ${(v.estadoEntrega === 'pendiente') ? `
            <div style="display: flex; flex-direction: column; gap: 4px; align-items: flex-start;">
              <span class="badge badge-warning" style="font-size: 0.75em;">⏳ Pendiente</span>
              <button class="btn btn-xs btn-success btn-marcar-entregado" data-id="${v.id}" style="padding: 2px 6px; font-size: 11px;" title="Confirmar entrega física">
                ✅ Entregado
              </button>
            </div>
          ` : `<span class="badge badge-success" style="font-size: 0.75em;">✅ Entregado</span>`}
        </td>
        ${showAcciones ? `
          <td>
            <button class="btn btn-sm btn-secondary btn-delete-venta" data-id="${v.id}" title="Eliminar">🗑️</button>
          </td>
        ` : ''}
      </tr>
    `;
  }).join('');

  if (showAcciones) {
    tbody.querySelectorAll('.btn-delete-venta').forEach(btn => {
      btn.addEventListener('click', () => deleteVenta(btn.dataset.id));
    });

    tbody.querySelectorAll('.btn-delete-abono').forEach(btn => {
      btn.addEventListener('click', () => {
        const abonoId = btn.dataset.id;
        const montoVal = parseFloat(btn.dataset.monto) || 0;
        const clienteNom = btn.dataset.cliente || 'Cliente';
        openModal({
          title: 'Anular / Eliminar Abono',
          content: `
            <p>¿Estás seguro de que deseas anular este abono de <strong>${Utils.formatCurrency(montoVal)}</strong> de <strong>${clienteNom}</strong>?</p>
            <p class="text-muted" style="font-size: 13px; margin-top: 8px;">
              ⚠️ Esta acción eliminará el abono del sistema, actualizará el saldo del cliente y el flujo de caja.
            </p>
          `,
          saveLabel: 'Sí, Anular Abono',
          onSave: () => {
            store.delete('abonos', abonoId);
            closeModal();
            showToast('Abono anulado con éxito', 'success');
            renderVentasTable();
          }
        });
      });
    });
  }

  tbody.querySelectorAll('.btn-marcar-entregado').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      store.update('ventas', id, { estadoEntrega: 'entregado', fechaEntrega: Utils.nowISO() });
      showToast('Entrega confirmada correctamente', 'success');
      actualizarIndicadoresPendientesGlobal();
      renderVentasTable();
    });
  });

  renderRefillMetasProgressBar();
}

export function renderRefillMetasProgressBar() {
  const slot = document.getElementById('refill-metas-progress-slot');
  if (!slot) return;

  const email = getEmailLicenciaActiva();
  if (!esCuentaRefillH2O(email)) {
    slot.innerHTML = '';
    return;
  }

  const cfg = getMetasRefillConfigLocal(store);
  const sede = (cfg.sedes || []).find(s =>
    s && s.activa !== false && s.email && s.email.trim().toLowerCase() === email
  );
  if (!sede || !Array.isArray(sede.metas) || sede.metas.length === 0) {
    slot.innerHTML = '';
    return;
  }

  const rango = getRangoSemanaLunSab();
  const ventaSem = calcularVentaRealSemana(store.getAll('ventas') || [], store.getAll('abonos') || [], rango);
  const ev = evaluarProgresoMetasSede(sede, ventaSem.totalUSD);
  const todayISO = Utils.todayISO();

  let statusBadgeHTML = '';
  if (ev.metaAlcanzada && !ev.proximaMeta) {
    statusBadgeHTML = `<span style="background:#DCFCE7; color:#166534; border:1px solid #86EFAC; padding:3px 10px; border-radius:999px; font-size:12px; font-weight:700;">🏆 ¡Meta Máxima Alcanzada! (+$${Utils.formatNumber(ev.bonoPorEmpleadoUSD)}/emp)</span>`;
  } else if (ev.metaAlcanzada) {
    statusBadgeHTML = `<span style="background:#DCFCE7; color:#166534; border:1px solid #86EFAC; padding:3px 10px; border-radius:999px; font-size:12px; font-weight:700;">✅ Meta ${ev.metaAlcanzada.nivel} Lograda (+$${Utils.formatNumber(ev.bonoPorEmpleadoUSD)}/emp)</span>`;
  } else {
    statusBadgeHTML = `<span style="background:#F3E8FF; color:#6B21A8; border:1px solid #D8B4FE; padding:3px 10px; border-radius:999px; font-size:12px; font-weight:700;">🎯 Meta 1: faltan ${Utils.formatCurrency(ev.faltanteProximaUSD)}</span>`;
  }

  const hitosTicksHTML = ev.hitos.map(h => `
    <div style="position:absolute; left:${h.pctPos}%; top:0; bottom:0; width:2px; background:${h.alcanzada ? 'rgba(255,255,255,0.85)' : 'rgba(15,23,42,0.22)'}; transform:translateX(-1px);" title="Meta ${h.nivel}: ${Utils.formatCurrency(h.montoUSD)} (+$${h.bonoUSD}/emp)"></div>
  `).join('');

  const hitosPillsHTML = ev.hitos.map(h => `
    <span style="display:inline-flex; align-items:center; gap:4px; padding:2px 8px; border-radius:999px; font-size:11.5px; font-weight:700; background:${h.alcanzada ? '#DCFCE7' : '#F8FAFC'}; color:${h.alcanzada ? '#166534' : '#475569'}; border:1px solid ${h.alcanzada ? '#86EFAC' : '#CBD5E1'};">
      ${h.alcanzada ? '✓' : '○'} Meta ${h.nivel}: ${Utils.formatCurrency(h.montoUSD)} <span style="opacity:0.85;">($${Utils.formatNumber(h.bonoUSD)}/emp)</span>
    </span>
  `).join('');

  const diasGridHTML = rango.dias.map(d => {
    const montoDia = ventaSem.porDia[d.iso] || 0;
    const isHoy = d.iso === todayISO;
    return `
      <div style="padding:5px 6px; border-radius:8px; text-align:center; background:${isHoy ? '#EEF2FF' : '#F8FAFC'}; border:1px solid ${isHoy ? '#818CF8' : '#E2E8F0'};">
        <div style="font-size:10.5px; font-weight:700; color:${isHoy ? '#4338CA' : '#64748B'};">${d.label} ${d.shortDate}</div>
        <div style="font-size:12px; font-weight:800; color:${montoDia > 0 ? '#047857' : '#94A3B8'}; margin-top:1px;">${Utils.formatCurrency(montoDia)}</div>
      </div>
    `;
  }).join('');

  slot.innerHTML = `
    <div class="card" style="margin-bottom: 14px; padding: 12px 16px; border-left: 4px solid ${ev.metaAlcanzada ? '#10B981' : '#7C3AED'};">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <strong style="font-size:14.5px; color:#0F172A;">🏆 Progreso Semanal de Metas · ${Utils.escapeHtml(sede.nombre)}</strong>
          <span style="font-size:11.5px; font-weight:700; color:#475569; background:#F1F5F9; padding:2px 8px; border-radius:6px;">
            ${rango.etiquetaRango} · ${rango.esDomingo ? 'Semana Cerrada' : `Día ${rango.diaActualIdx} de 6`}
          </span>
        </div>
        ${statusBadgeHTML}
      </div>

      <div style="display:flex; justify-content:space-between; align-items:baseline; flex-wrap:wrap; gap:8px; margin-bottom:6px; font-size:13px;">
        <div>
          <span class="text-muted">Venta real acumulada (Lun–Sáb):</span>
          <strong style="font-size:16.5px; color:#0F172A; margin-left:4px;">${Utils.formatCurrency(ev.totalSemanalUSD)}</strong>
        </div>
        <div style="font-size:12.5px; color:#475569;">
          ${ev.proximaMeta
            ? `Siguiente objetivo: <strong>Meta ${ev.proximaMeta.nivel}</strong> (${Utils.formatCurrency(ev.proximaMeta.montoUSD)} · bono <strong>$${Utils.formatNumber(ev.proximaMeta.bonoUSD)}/emp</strong> · faltan <strong>${Utils.formatCurrency(ev.faltanteProximaUSD)}</strong>)`
            : `<strong>Meta máxima (${Utils.formatCurrency(ev.metaMaximaUSD)}) completada al 100%</strong>`}
        </div>
      </div>

      <div style="position:relative; height:12px; background:#E2E8F0; border-radius:999px; overflow:hidden; margin-bottom:8px;">
        <div style="width:${ev.progresoPctGlobal}%; height:100%; border-radius:999px; transition:width 0.35s ease; background:${ev.metaAlcanzada ? 'linear-gradient(90deg, #10B981 0%, #059669 100%)' : 'linear-gradient(90deg, #7C3AED 0%, #10B981 100%)'};"></div>
        ${hitosTicksHTML}
      </div>

      <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:10px;">
        ${hitosPillsHTML}
      </div>

      <div style="display:grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap:6px;">
        ${diasGridHTML}
      </div>
    </div>
  `;
}

export function openModalPedidosPendientes(onUpdate) {
  const todasVentas = store.getAll('ventas') || [];
  const pendientes = todasVentas.filter(v => v.estadoEntrega === 'pendiente')
    .sort((a, b) => new Date(a.fecha) - new Date(a.fecha)); // Los más antiguos primero

  if (pendientes.length === 0) {
    showToast('No hay pedidos pendientes de entrega', 'info');
    return;
  }

  const clientesMap = {};
  (store.getAll('clientes') || []).forEach(c => { clientesMap[c.id] = c; });

  const rowsHtml = pendientes.map(v => {
    const cli = clientesMap[v.clienteId];
    const clienteNombre = cli ? cli.nombre : 'Cliente General';
    const clienteTel = cli?.telefono ? ` · 📞 ${cli.telefono}` : '';
    const clienteDir = cli?.direccion ? `<div style="font-size: 11.5px; color: #64748B; margin-top: 2px;">📍 ${Utils.escapeHtml(cli.direccion)}</div>` : '';
    
    let detallesHtml = '';
    if (v.detalles && Array.isArray(v.detalles) && v.detalles.length > 0) {
      detallesHtml = v.detalles.map(d => `${d.cantidad}x ${Utils.escapeHtml(d.nombre || '')}`).join(', ');
    } else {
      detallesHtml = `${v.botellones || 0} botellones`;
    }

    const delivBadge = (v.delivery > 0 || (v.botellones === 0 && v.total > 0))
      ? `<span class="badge" style="background: #E0F2FE; color: #0369A1; font-size: 11px; margin-left: 4px;">🛵 Delivery</span>`
      : '';

    return `
      <tr style="border-bottom: 1px solid var(--color-border);">
        <td style="padding: 10px 8px; font-size: 12.5px; white-space: nowrap;">
          <strong>${Utils.formatDateTime(v.fecha)}</strong>
        </td>
        <td style="padding: 10px 8px;">
          <div style="font-weight: 700; font-size: 13.5px; color: var(--color-text-main);">
            ${Utils.escapeHtml(clienteNombre)}${delivBadge}
          </div>
          <div style="font-size: 12px; color: var(--color-text-secondary);">${clienteTel}</div>
          ${clienteDir}
        </td>
        <td style="padding: 10px 8px; font-size: 12.5px; color: var(--color-text-main);">
          ${detallesHtml}
        </td>
        <td style="padding: 10px 8px; text-align: right; font-weight: 700; font-size: 13.5px; white-space: nowrap;">
          ${Utils.formatCurrency(v.total || 0)}
        </td>
        <td style="padding: 10px 8px; text-align: center;">
          <button type="button" class="btn btn-sm btn-success btn-entregar-modal-p" data-id="${v.id}" style="padding: 4px 10px; font-size: 12px; font-weight: 700; border-radius: 6px; white-space: nowrap;">
            ✅ Marcar Entregado
          </button>
        </td>
      </tr>
    `;
  }).join('');

  openModal({
    title: `⏳ Pedidos Pendientes por Entregar (${pendientes.length})`,
    content: `
      <div style="padding: 4px 0;">
        <div style="background: #FEF3C7; border-left: 4px solid #F59E0B; padding: 10px 14px; border-radius: 6px; margin-bottom: 16px; font-size: 13px; color: #92400E;">
          💡 <strong>Recordatorio de Entregas:</strong> Estos pedidos fueron cobrados o cargados al sistema pero quedaron marcados como pendientes de entrega física.
        </div>
        
        <div style="max-height: 400px; overflow-y: auto; border: 1px solid var(--color-border); border-radius: 8px;">
          <table class="table" style="width: 100%; border-collapse: collapse; margin-bottom: 0;">
            <thead style="background: #F8FAFC; position: sticky; top: 0; z-index: 2;">
              <tr>
                <th style="padding: 8px; font-size: 12px;">Fecha/Hora</th>
                <th style="padding: 8px; font-size: 12px;">Cliente / Destino</th>
                <th style="padding: 8px; font-size: 12px;">Detalle de Productos</th>
                <th style="padding: 8px; font-size: 12px; text-align: right;">Total</th>
                <th style="padding: 8px; font-size: 12px; text-align: center;">Acción</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </div>
    `,
    showSave: false
  });

  const modalEl = document.querySelector('.modal-container') || document.body;
  modalEl.querySelectorAll('.btn-entregar-modal-p').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const id = btn.dataset.id;
      store.update('ventas', id, { estadoEntrega: 'entregado', fechaEntrega: Utils.nowISO() });
      showToast('✅ Entrega confirmada con éxito', 'success');
      closeModal();
      actualizarIndicadoresPendientesGlobal();
      if (typeof onUpdate === 'function') onUpdate();
    });
  });
}

let posGlobalAbortCtrl = null;

export function renderNuevaVentaForm(container) {
  if (posGlobalAbortCtrl) {
    posGlobalAbortCtrl.abort();
  }
  posGlobalAbortCtrl = new AbortController();
  const posSignal = posGlobalAbortCtrl.signal;

  const clientes = store.getAll('clientes');
  const tipos = store.getConfig('tiposBotellon') || [{ id: '20l', nombre: 'Botellón 20 Litros', litros: 20, precio: 1.50 }];
  const tarifasDelivery = store.getTarifasDelivery(true);
  const repartidores = store.getConfig('repartidores') || [];
  const inventario = store.getInventarioActual();
  const metodosActivos = store.getMetodosPago(true);
  const isUsdMethod = (id) => {
    const found = store.getMetodosPago(false).find(m => m.id === id);
    return found ? (found.moneda === 'USD') : (id === 'efectivo_usd');
  };

  const formatMetodoOption = (m) => {
    const hasCurrency = /\((usd|bs|\$)\)/i.test(m.label);
    const displayLabel = hasCurrency ? m.label : `${m.label} (${m.moneda || 'Bs'})`;
    return `${m.icon || '💳'} ${displayLabel}`;
  };

  let carrito = [];

  const content = `

      <!-- Estilos para el Catálogo Táctil POS y Split Layout -->
      <style>
        #form-venta.pos-viewport-shell {
          display: flex;
          flex-direction: column;
          height: calc(100vh - 14px);
          height: calc(100dvh - 14px);
          min-height: 520px;
          box-sizing: border-box;
          padding-bottom: 12px;
        }
        #form-venta.pos-viewport-shell > .page-header,
        #form-venta.pos-viewport-shell > #pos-alerts-row,
        #form-venta.pos-viewport-shell > .pos-bottom-checkout-bar {
          flex-shrink: 0;
        }
        .pos-alerts-row {
          display: flex;
          align-items: stretch;
          gap: 8px;
          margin-bottom: 6px;
          width: 100%;
        }
        .pos-alerts-row .pos-alert-banner {
          flex: 1 1 0;
          min-width: 0;
          padding: 4px 10px;
          min-height: 42px;
          box-sizing: border-box;
          border-radius: 8px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          font-size: 12px;
        }
        .pos-alerts-row .pos-alert-banner .pos-alert-text {
          min-width: 0;
          line-height: 1.2;
        }
        .pos-alerts-row .pos-alert-banner .pos-alert-btn {
          flex-shrink: 0;
          height: 30px;
          padding: 0 10px;
          line-height: 1;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          border: none;
          font-weight: 700;
          border-radius: 6px;
          font-size: 11.5px;
          cursor: pointer;
          white-space: nowrap;
        }
        @media (max-width: 780px) {
          .pos-alerts-row {
            flex-direction: column;
          }
        }
        .pos-main-split {
          display: grid;
          grid-template-columns: 1fr 1.25fr;
          gap: 8px;
          align-items: stretch;
          flex: 1 1 0;
          min-height: 220px;
          height: auto;
        }
        .pos-left-column {
          min-width: 0;
          background: #ffffff;
          border: 1px solid var(--color-border);
          border-radius: 12px;
          box-shadow: 0 2px 8px rgba(0,0,0,0.03);
          display: flex;
          flex-direction: column;
          height: 100%;
          overflow: hidden;
        }
        .pos-right-column {
          min-width: 0;
          background: #ffffff;
          border: 1px solid var(--color-border);
          border-radius: 12px;
          box-shadow: 0 2px 8px rgba(0,0,0,0.03);
          display: flex;
          flex-direction: column;
          height: 100%;
          overflow: hidden;
        }
        .pos-client-bar {
          padding: 8px 12px;
          border-bottom: 1px solid var(--color-border);
          background: #fafafa;
          flex-shrink: 0;
        }
        .pos-order-table-section {
          flex: 1;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          padding: 10px 12px;
          min-height: 0;
        }
        #carrito-container {
          flex: 1;
          overflow-y: auto;
          border: 1px solid var(--color-border);
          border-radius: 8px;
          background: #fff;
          min-height: 0;
        }
        .pos-catalog-section {
          flex: 1;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          padding: 10px 12px;
          background: #f8fafc;
          min-height: 0;
        }
        .pos-bottom-checkout-bar {
          margin-top: 8px;
          background: #ffffff;
          border: 1px solid var(--color-border);
          border-radius: 12px;
          padding: 8px 14px;
          box-shadow: 0 2px 10px rgba(0,0,0,0.03);
          flex-shrink: 0;
        }
        .pos-bottom-checkout-grid {
          display: grid;
          grid-template-columns: 1.35fr 1fr;
          gap: 16px;
          align-items: center;
        }
        .pos-bottom-left-pane {
          display: flex;
          flex-direction: column;
          gap: 5px;
          min-width: 0;
        }
        .pos-delivery-card {
          background: #f8fafc;
          border: 1px solid #E2E8F0;
          border-radius: 8px;
          padding: 3px 8px;
          display: flex;
          align-items: center;
          min-height: 28px;
        }
        .pos-condiciones-row {
          display: flex;
          align-items: center;
          gap: 10px;
          flex-wrap: wrap;
        }
        .pos-bottom-right-pane {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          padding-left: 16px;
          border-left: 1.5px solid var(--color-border);
          height: 100%;
        }
        .pos-bottom-checkout-bar .form-check {
          min-height: auto;
          margin-bottom: 0;
          gap: 4px;
        }
        .pos-bottom-checkout-bar .form-check input[type="checkbox"],
        .pos-bottom-checkout-bar .form-check input[type="radio"] {
          width: 16px;
          height: 16px;
          margin: 0;
        }
        .pos-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 6px;
          margin-bottom: 8px;
          flex-shrink: 0;
        }
        .pos-category-tabs {
          display: flex;
          gap: 6px;
          flex-shrink: 0;
        }
        .pos-cat-pill {
          border: 1.5px solid #CBD5E1;
          background: #ffffff;
          color: #334155;
          padding: 6px 14px;
          border-radius: 20px;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.18s ease;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          user-select: none;
          height: 36px;
          box-sizing: border-box;
        }
        .pos-cat-pill span {
          font-size: 15px;
        }
        .pos-cat-pill:hover {
          background: #F1F5F9;
          border-color: #94A3B8;
        }
        .pos-cat-pill.active {
          background: var(--color-primary-900, #1B4332);
          color: #ffffff;
          border-color: var(--color-primary-900, #1B4332);
          box-shadow: 0 2px 6px rgba(27, 67, 50, 0.22);
        }
        .pos-products-grid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 8px;
          overflow-y: auto;
          padding: 8px 6px 4px 6px;
          flex: 1;
          align-content: start;
        }
        .pos-product-card {
          background: #ffffff;
          border: 1.5px solid #E2E8F0;
          border-radius: 10px;
          padding: 9px;
          display: flex;
          flex-direction: column;
          cursor: pointer;
          position: relative;
          transition: transform 0.12s ease, box-shadow 0.15s ease, border-color 0.15s ease;
          user-select: none;
          min-height: 115px;
        }
        .pos-product-card:hover {
          transform: translateY(-2px);
          border-color: #2D6A4F;
          box-shadow: 0 4px 12px rgba(45, 106, 79, 0.12);
        }
        .pos-product-card.in-cart {
          border-color: #2D6A4F;
          background: #F7FEFA;
        }
        .pos-product-card.is-agotado {
          opacity: 0.52;
          cursor: not-allowed;
          background: #fdf2f2;
          border-color: #fecaca !important;
        }
        .pos-product-card.is-agotado:hover {
          transform: none !important;
          box-shadow: none !important;
          border-color: #f87171 !important;
        }
        .pos-product-card.is-agotado:active {
          transform: none !important;
        }
        .pos-product-card.is-agotado .pos-card-add-btn {
          background: #fee2e2;
          color: #dc2626;
          border-color: #fca5a5;
          cursor: not-allowed;
        }
        .pos-card-qty-badge {
          position: absolute;
          top: -6px;
          right: -6px;
          background: #10B981;
          color: #ffffff;
          font-size: 10.5px;
          font-weight: 800;
          border-radius: 10px;
          padding: 1px 7px;
          box-shadow: 0 2px 6px rgba(16, 185, 129, 0.45);
          z-index: 2;
          animation: pulseScale 0.2s ease;
        }
        @keyframes pulseScale {
          0% { transform: scale(0.6); }
          70% { transform: scale(1.15); }
          100% { transform: scale(1); }
        }
        .pos-card-top-row {
          display: flex;
          align-items: center;
          gap: 5px;
          margin-bottom: 4px;
          flex-wrap: nowrap;
          overflow: hidden;
        }
        .pos-card-icon {
          width: 28px;
          height: 28px;
          border-radius: 7px;
          background: #EBF7F0;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 15px;
          margin-bottom: 0;
          flex-shrink: 0;
        }
        .pos-card-icon.producto {
          background: #EFF6FF;
        }
        .pos-card-title {
          font-size: 12.5px;
          font-weight: 700;
          color: #1E293B;
          line-height: 1.3;
          margin: auto 0;
          padding: 6px 0;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .pos-tag-litros {
          background: #E0F2FE;
          color: #0369A1;
          font-size: 11px;
          font-weight: 700;
          padding: 2px 6px;
          border-radius: 5px;
          line-height: 1.2;
          display: inline-flex;
          align-items: center;
          flex-shrink: 0;
        }
        .pos-tag-stock {
          background: #F1F5F9;
          color: #475569;
          font-size: 11px;
          font-weight: 700;
          padding: 2px 6px;
          border-radius: 5px;
          line-height: 1.2;
          display: inline-flex;
          align-items: center;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .pos-tag-stock.low {
          background: #FEF3C7;
          color: #92400E;
        }
        .pos-tag-stock.empty {
          background: #FEE2E2;
          color: #991B1B;
        }
        .pos-tag-cortesia {
          background: #EDE9FE;
          color: #6D28D9;
          font-size: 13px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 24px;
          height: 24px;
          border-radius: 50%;
          line-height: 1;
          flex-shrink: 0;
          cursor: help;
        }
        .pos-card-footer {
          display: flex;
          justify-content: space-between;
          align-items: flex-end;
          margin-top: auto;
          padding-top: 6px;
          border-top: 1px dashed #E2E8F0;
        }
        .pos-card-price-primary {
          font-size: 13px;
          font-weight: 800;
          color: #1B4332;
          line-height: 1.1;
        }
        .pos-card-price-secondary {
          font-size: 10px;
          color: #64748B;
          font-weight: 600;
        }
        .pos-card-add-btn {
          width: 24px;
          height: 24px;
          border-radius: 50%;
          background: #EBF7F0;
          color: #2D6A4F;
          border: 1px solid #B7E4C7;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 14px;
          font-weight: 800;
          transition: all 0.15s ease;
          cursor: pointer;
          flex-shrink: 0;
        }
        .pos-product-card:hover .pos-card-add-btn {
          background: #2D6A4F;
          color: #ffffff;
          border-color: #2D6A4F;
        }
        .pos-empty-state {
          grid-column: 1 / -1;
          text-align: center;
          padding: 24px;
          color: var(--color-text-secondary);
          background: #ffffff;
          border-radius: 8px;
          border: 1px dashed #CBD5E1;
        }

        @media (max-width: 960px) and (min-width: 701px) {
          .pos-main-split {
            gap: 8px;
          }
          .pos-products-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }

        @media (max-width: 700px) {
          #form-venta.pos-viewport-shell {
            height: auto;
            min-height: 0;
            padding-bottom: 8px;
          }
          .pos-main-split {
            flex: none;
            grid-template-columns: 1fr;
            height: auto;
            min-height: 0;
          }
          .pos-left-column, .pos-right-column {
            height: auto;
            min-height: 0;
          }
          .pos-products-grid {
            grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
            max-height: 350px;
          }
          .pos-bottom-checkout-grid {
            grid-template-columns: 1fr;
            gap: 12px;
          }
          .pos-bottom-right-pane {
            border-left: none;
            border-top: 1.5px solid var(--color-border);
            padding-left: 0;
            padding-top: 10px;
          }
        }
      </style>

      <div class="pos-main-split">
        <!-- COLUMNA IZQUIERDA: Clientes y Productos en Pedido (Arriba) -->
        <div class="pos-left-column">
          <!-- Barra Cliente -->
          <div class="pos-client-bar">
            <div style="display: grid; grid-template-columns: 1fr auto auto auto; gap: 6px; align-items: center;">
              <div class="search-container" style="position: relative; display: flex; align-items: center;">
                <input type="text" class="form-control" id="search-cliente-input" placeholder="🔍 Cliente: Nombre o RIF (o General)..." autocomplete="off" style="height: 36px; font-size: 12.5px; padding-right: 90px; border-radius: 6px;"/>
                <span id="cliente-balance-badge" style="position: absolute; right: 6px; font-size: 11px; pointer-events: none; z-index: 2;"></span>
                <input type="hidden" name="clienteId" id="hidden-cliente-id" value=""/>
                <div id="search-cliente-results" class="search-results"></div>
              </div>
              <button type="button" class="btn" id="btn-quick-new-cliente" style="height: 36px; white-space: nowrap; padding: 0 9px; font-size: 12px; background: var(--color-success-light); color: var(--color-success); border: 1px solid var(--color-success-light); font-weight: 700; border-radius: 6px;" title="Registrar nuevo cliente">+ Nuevo</button>
              <button type="button" class="btn btn-secondary" id="btn-quick-abono" style="height: 36px; white-space: nowrap; padding: 0 9px; font-size: 12px; font-weight: 700; border-radius: 6px;" title="Registrar abono de cliente">💵 Abono</button>
              <button type="button" class="btn btn-secondary" id="btn-quick-propina" style="height: 36px; white-space: nowrap; padding: 0 9px; font-size: 12px; font-weight: 700; border-radius: 6px; background: #FEF3C7; color: #92400E; border: 1px solid #FDE68A;" title="Registrar propina">🎁</button>
            </div>
          </div>

          <!-- Productos en Pedido (Scrollable) -->
          <div class="pos-order-table-section">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
              <span style="font-weight: 700; font-size: 13px; color: #1E293B;">🛒 Productos en Pedido</span>
              <button type="button" id="btn-vaciar-carrito" style="background: transparent; border: none; color: #EF4444; font-size: 11.5px; font-weight: 700; cursor: pointer; display: none; align-items: center; gap: 3px; padding: 2px 6px; border-radius: 4px;" title="Vaciar todos los productos del pedido">
                🗑️ Vaciar
              </button>
            </div>
            
            <div class="table-container mb-sm" id="carrito-container">
              <table class="table table-sm" style="margin-bottom: 0;">
                <thead>
                  <tr style="background: #f8fafc;">
                    <th style="padding-left: 8px; font-size: 11px;">Producto</th>
                    <th style="text-align:center; width: 115px; font-size: 11px;">Cant.</th>
                    <th style="text-align:right; width: 80px; font-size: 11px;">Subtotal</th>
                    <th style="text-align:right; width: 28px; padding-right: 6px;"></th>
                  </tr>
                </thead>
                <tbody id="carrito-tbody"></tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- COLUMNA DERECHA: Catálogo Completo al 100% de Altura -->
        <div class="pos-right-column">
          <div class="pos-catalog-section">
            <div class="pos-header">
              <div class="pos-category-tabs" id="pos-category-tabs">
                <button type="button" class="pos-cat-pill active" data-cat="recarga">
                  <span>💧</span> Recargas
                </button>
                <button type="button" class="pos-cat-pill" data-cat="producto">
                  <span>📦</span> Productos
                </button>
              </div>
              <div style="display: flex; align-items: center; gap: 6px; min-width: 0;">
                <input type="text" id="pos-search-input" class="form-control" placeholder="🔍 Buscar..." style="height: 36px; font-size: 12.5px; width: 140px; max-width: 160px; padding: 4px 10px; border-radius: 18px; border: 1.5px solid #CBD5E1; background: #fff; box-sizing: border-box; outline: none;"/>
              </div>
            </div>

            <div class="pos-products-grid" id="pos-products-grid">
              <!-- Renderizado dinámico de fichas (3 columnas) -->
            </div>
          </div>
        </div>
      </div>

      <!-- BARRA INFERIOR COMPLETA RESERVADA: Liquidación a la Izquierda + Total y Registrar a la Derecha -->
      <div class="pos-bottom-checkout-bar">
        <div class="pos-bottom-checkout-grid">
          
          <!-- LADO IZQUIERDO: Delivery, Condiciones y Métodos de Pago con máxima holgura -->
          <div class="pos-bottom-left-pane">
            <!-- Delivery en una sola fila -->
            <div class="pos-delivery-card">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%;">
                <label class="form-check" style="margin: 0; min-height: auto; cursor: pointer; white-space: nowrap; flex-shrink: 0;">
                  <input type="checkbox" id="check-delivery"/>
                  <span style="font-weight: 700; font-size: 12.5px;">🚚 Delivery</span>
                </label>

                <div id="container-monto-delivery" style="display: none; align-items: center; gap: 6px; flex: 1; min-width: 0;">
                  <select class="form-control" id="tipo-tarifa-delivery" style="flex: 1.2; min-width: 100px; font-size: 11.5px; height: 30px; padding: 2px 6px;" title="Zona">
                    ${tarifasDelivery.map((t, idx) => `
                      <option value="${t.id}" data-precio="${t.precio}" ${idx === 0 ? 'selected' : ''}>
                        ${t.id === 'local' ? '📍' : (t.id === 'afuera' ? '🚗' : '🚚')} ${Utils.escapeHtml(t.nombre)} ($${Utils.formatNumber(t.precio, true)})
                      </option>
                    `).join('')}
                  </select>
                  <div style="position: relative; width: 48px; flex-shrink: 0;">
                    <input type="number" class="form-control" id="cant-delivery" value="1" min="1" step="1" title="Viajes" style="padding-left: 14px; padding-right: 2px; font-size: 11.5px; height: 30px; text-align: center;"/>
                    <span style="position: absolute; left: 3px; top: 50%; transform: translateY(-50%); font-size: 10px; color: var(--color-text-secondary);">x</span>
                  </div>
                  <div style="position: relative; width: 68px; flex-shrink: 0;">
                    <input type="number" class="form-control" id="monto-delivery" step="0.01" min="0" placeholder="0.00" title="Precio por viaje" style="padding-left: 14px; padding-right: 2px; font-size: 11.5px; height: 30px; text-align: center;"/>
                    <span style="position: absolute; left: 4px; top: 50%; transform: translateY(-50%); font-size: 10.5px; color: var(--color-text-secondary);">$</span>
                  </div>
                  <select class="form-control" id="repartidor-delivery" style="flex: 1.1; min-width: 100px; font-size: 11.5px; height: 30px; padding: 2px 6px;" title="Repartidor">
                    <option value="">Sin repartidor</option>
                    ${repartidores.map(r => `<option value="${r.id}">${Utils.escapeHtml(r.nombre)}</option>`).join('')}
                  </select>
                </div>

                <label class="form-check" style="margin: 0; min-height: auto; cursor: pointer; white-space: nowrap; flex-shrink: 0; margin-left: auto;">
                  <input type="checkbox" id="check-pendiente-entrega"/>
                  <span style="color: var(--color-warning-dark); font-weight: 700; font-size: 12px;">⏳ Pendiente</span>
                </label>
              </div>
            </div>

            <!-- Condición de Operación -->
            <div class="pos-condiciones-row">
              <label class="form-check" style="cursor: pointer; font-size: 12px; margin-bottom: 0;">
                <input type="radio" name="tipo" value="contado" checked/>
                <span style="font-weight: 600;">Contado</span>
              </label>
              <label class="form-check" style="cursor: pointer; font-size: 12px; margin-bottom: 0;">
                <input type="radio" name="tipo" value="credito"/>
                <span style="font-weight: 600;">Crédito</span>
              </label>
              <label class="form-check" style="cursor: pointer; font-size: 12px; margin-bottom: 0;">
                <input type="radio" name="tipo" value="convenio"/>
                <span style="font-weight: 600;">Convenio</span>
              </label>
              <label class="form-check" style="cursor: pointer; font-size: 12px; margin-bottom: 0;">
                <input type="radio" name="tipo" value="garantia"/>
                <span style="font-weight: 600;">Garantía</span>
              </label>
              <label class="form-check" style="cursor: pointer; font-size: 12px; margin-bottom: 0;">
                <input type="radio" name="tipo" value="cortesia"/>
                <span style="font-weight: 600;">Cortesía</span>
              </label>
            </div>

            <!-- Métodos de Pago -->
            <div id="seccion-pagos" style="margin-top: 2px;">
              <div id="container-btn-saldo-favor" style="display:none; margin-bottom: 4px;"></div>
              <div style="display: flex; align-items: flex-start; gap: 8px;">
                <div id="pagos-list" style="flex: 1; min-width: 0;">
                  <div class="pago-row" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <label class="form-label" style="margin: 0; font-size: 12px; font-weight: 700; white-space: nowrap; flex-shrink: 0;">Métodos de Pago:</label>
                    <div class="form-group" style="margin-bottom: 0; flex: 1.3; min-width: 140px;">
                      <select class="form-control pago-metodo" style="height: 34px; font-size: 12px;">
                        ${metodosActivos.map(m => `<option value="${m.id}" ${m.id === 'punto' ? 'selected' : ''}>${formatMetodoOption(m)}</option>`).join('')}
                      </select>
                    </div>
                    <div class="form-group" style="margin-bottom: 0; flex: 1; min-width: 90px;">
                      <input type="number" class="form-control pago-monto" step="0.01" min="0" value="0.00" placeholder="0.00" style="height: 34px; font-size: 12.5px; font-weight: 600;"/>
                    </div>
                    <div class="form-group pago-ref-container" style="width: 100%; margin-top: 4px; display: none;">
                      <div style="display: flex; gap: 8px; width: 100%;">
                        <div style="flex: 1; min-width: 0;">
                          <input type="text" class="form-control pago-referencia" placeholder="Nº de Referencia" style="height: 30px; font-size: 11.5px; width: 100%;"/>
                        </div>
                        <div class="pago-telefono-wrapper" style="flex: 1; min-width: 0;">
                          <input type="text" class="form-control pago-telefono" placeholder="Nº de Teléfono" style="height: 30px; font-size: 11.5px; width: 100%;"/>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <button type="button" class="btn btn-xs btn-secondary" id="btn-add-pago-venta" style="font-size: 12px; font-weight: 700; height: 34px; padding: 0 10px; white-space: nowrap; flex-shrink: 0;" title="Añadir otro método de pago">+ Añadir</button>
              </div>

              <!-- Calculadora de Vuelto -->
              <div id="panel-vuelto-calculadora" style="display:none; background: #ECFDF5; border: 1.5px dashed #10B981; border-radius: 6px; padding: 4px 10px; margin-top: 4px; justify-content: space-between; align-items: center;">
                <div style="display: flex; align-items: center; gap: 6px;">
                  <span style="font-size: 14px;">💵</span>
                  <div>
                    <div style="font-size: 10px; font-weight: 700; color: #065F46; text-transform: uppercase;">Vuelto a Entregar:</div>
                    <div style="font-size: 9.5px; color: #047857;">Monto recibido supera total</div>
                  </div>
                </div>
                <div style="text-align: right;">
                  <div id="txt-vuelto-usd" style="font-size: 14px; font-weight: 800; color: #065F46; line-height: 1.1;">$0.00</div>
                  <div id="txt-vuelto-bs" style="font-size: 10.5px; font-weight: 700; color: #047857; line-height: 1.1;">Bs 0,00</div>
                </div>
              </div>

              <div class="alert-panel info mt-xs" id="pago-diff-panel" style="display:none; justify-content: space-between; padding: 4px 8px; font-size: 11px;">
                 <span>Abono Extra a cuenta:</span>
                 <strong id="pago-diff-monto">$0.00</strong>
              </div>
            </div>

            <div id="seccion-info-credito" style="display:none; padding: 6px 10px; background: var(--color-bg-secondary); border-radius: var(--radius-md); font-size: 11.5px; color: var(--color-text-secondary);">
              ℹ️ Esta venta se registrará bajo modalidad de <strong id="texto-tipo-venta">Crédito</strong> (sin cobro inmediato).
            </div>
          </div>

          <!-- LADO DERECHO: Total a Cobrar y Botón Registrar Venta con su propio espacio holgado -->
          <div class="pos-bottom-right-pane">
            <div style="min-width: 0;">
              <span style="font-size: 11.5px; font-weight: 700; color: var(--color-text-secondary); display: block; line-height: 1; text-transform: uppercase; letter-spacing: 0.5px;">Total a Cobrar:</span>
              <div id="total-venta" style="display: flex; align-items: baseline; gap: 8px; margin-top: 4px; flex-wrap: wrap;">
                <span style="font-size: 26px; font-weight: 900; color: #065f46; line-height: 1;">Bs 0,00</span>
                <span style="font-size: 15px; font-weight: 700; opacity: 0.85; color: var(--color-text-secondary); line-height: 1;">$0.00</span>
              </div>
            </div>
            <button type="button" class="btn btn-primary" id="btn-save-venta-home" style="flex: 1; max-width: 250px; min-width: 170px; height: 50px; font-size: 15.5px; font-weight: 800; border-radius: 10px; box-shadow: 0 4px 14px rgba(45,106,79,0.3); display: inline-flex; align-items: center; justify-content: center; gap: 6px; cursor: pointer;">
              <span>Registrar Venta</span>
              <span style="font-size: 18px;">✓</span>
            </button>
          </div>

        </div>
      </div>
  `;

  const moduloCaudalimetro = store.getConfig('moduloCaudalimetro') || false;
  const unidadCaudalimetro = store.getConfig('unidadCaudalimetro') || 'L';
  const todayStr = Utils.todayISO();
  const lecturaHoy = store.getLecturaCaudalimetro(todayStr);
  const pendientesGlobales = (store.getAll('ventas') || []).filter(v => v.estadoEntrega === 'pendiente');
  const capacidadTanque = parseFloat(inventario.capacidadTanque) || 30000;
  const litrosTanque = parseFloat(inventario.litros) || 0;
  const pctTanque = capacidadTanque > 0 ? Math.round((litrosTanque / capacidadTanque) * 100) : 0;
  const tanqueVacio = litrosTanque <= 0;
  const tanqueBajo = !tanqueVacio && pctTanque < 15;
  const bloquearSinAguaCfg = store.getConfig('bloquearVentaSinAgua') === true;

  const formHtml = `
    <div style="padding: 0;">
      <form id="form-venta" class="pos-viewport-shell">
        <div class="page-header" style="margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
          <div></div>
          
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <!-- Tasa de Cambio -->
            <div style="display: flex; align-items: center; gap: 6px; background: #ffffff; border: 1px solid var(--color-border); padding: 4px 10px; border-radius: 8px; box-shadow: 0 1px 2px rgba(0,0,0,0.03);">
              <label for="input-tasa" style="margin: 0; font-size: 11.5px; font-weight: 700; color: var(--color-text-secondary); white-space: nowrap; cursor: pointer;">Tasa (Bs/$):</label>
              <input type="text" class="form-control" id="input-tasa" value="${Utils.formatNumber(store.getConfig('tasaCambio') || 40.00, true)}" style="width: 105px; height: 32px; font-size: 13.5px; font-weight: 700; padding: 2px 6px; text-align: center; border-radius: 6px;" required/>
            </div>

            <!-- Fecha de Venta -->
            <div style="display: flex; align-items: center; gap: 6px; background: #ffffff; border: 1px solid var(--color-border); padding: 4px 10px; border-radius: 8px; box-shadow: 0 1px 2px rgba(0,0,0,0.03);">
              <label for="input-fecha" style="margin: 0; font-size: 11.5px; font-weight: 700; color: var(--color-text-secondary); white-space: nowrap; cursor: pointer;">Fecha:</label>
              <input type="date" class="form-control" name="fecha" id="input-fecha" value="${Utils.todayISO()}" style="width: 135px; height: 32px; font-size: 12.5px; font-weight: 600; padding: 2px 6px; border-radius: 6px;" required/>
            </div>

            <!-- Disponibilidad del Agua -->
            <div id="badge-disp-tanque-pv" class="${tanqueVacio || tanqueBajo ? 'alert-panel' : 'alert-panel info'}" style="margin: 0; padding: 4px 12px; border-radius: 8px; display: flex; align-items: center; gap: 6px; height: 42px; ${tanqueVacio ? 'background: #FEF2F2; border: 1.5px solid #EF4444; color: #B91C1C; cursor: pointer;' : (tanqueBajo ? 'background: #FFFBEB; border: 1.5px solid #F59E0B; color: #92400E; cursor: pointer;' : '')}" title="${tanqueVacio ? 'Tanque vacío (0 L) - Clic para registrar cisterna' : (tanqueBajo ? `Nivel bajo (${pctTanque}%) - Clic para registrar cisterna` : 'Litros de agua disponibles en tanque')}">
              <span style="font-size: 14px;">${tanqueVacio ? '⚠️ Tanque:' : (tanqueBajo ? '⚠️ Disp:' : '💧 Disp:')}</span>
              <strong style="font-size: 16px; margin-left: 2px;">${Utils.formatNumber(litrosTanque)} L${tanqueBajo ? ` (${pctTanque}%)` : ''}</strong>
            </div>

            <!-- Botón Caja Chica (Inicio, Retiros y Cierre) -->
            <button type="button" id="btn-caja-chica-pv" class="btn" style="height: 42px; padding: 0 12px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: 13px; font-weight: 700; border-radius: 8px; background: #FFFBEB; border: 1.5px solid #F59E0B; color: #92400E; cursor: pointer; box-shadow: 0 1px 2px rgba(0,0,0,0.03);" title="Registrar inicio de caja chica, retiros y cierre">
              <span style="font-size: 18px; line-height: 1;">💰</span>
              <span>Caja Chica</span>
            </button>

            <!-- Botón Reloj Medidor (Solo ícono) -->
            ${moduloCaudalimetro ? `
              <button type="button" id="widget-caudalimetro-pv" class="btn" style="width: 42px; height: 42px; padding: 0; display: inline-flex; align-items: center; justify-content: center; position: relative; border-radius: 8px; font-size: 20px; background: #ffffff; border: 1.5px solid #10B981; cursor: pointer; box-shadow: 0 1px 2px rgba(0,0,0,0.03);" title="Reloj Medidor (${unidadCaudalimetro}) - ${lecturaHoy.inicial !== null ? `Ini: ${lecturaHoy.inicial.toLocaleString()}` : 'Sin registrar'}${lecturaHoy.final !== null ? ` · Fin: ${lecturaHoy.final.toLocaleString()} (${lecturaHoy.litrosReloj.toLocaleString()} L)` : ''}. Clic para registrar o actualizar">
                <span style="font-size: 20px; line-height: 1;">⏱️</span>
                ${lecturaHoy.inicial === null ? `
                  <span style="position: absolute; top: 3px; right: 3px; width: 8px; height: 8px; background: #EF4444; border-radius: 50%; border: 1.5px solid #fff;" title="Pendiente registrar lectura inicial"></span>
                ` : (lecturaHoy.final === null ? `
                  <span style="position: absolute; top: 3px; right: 3px; width: 8px; height: 8px; background: #F59E0B; border-radius: 50%; border: 1.5px solid #fff;" title="Lectura inicial registrada. Pendiente cierre"></span>
                ` : `
                  <span style="position: absolute; top: 3px; right: 3px; width: 8px; height: 8px; background: #10B981; border-radius: 50%; border: 1.5px solid #fff;" title="Lecturas del reloj completadas"></span>
                `)}
              </button>
            ` : ''}

            <!-- Botón Pedidos Pendientes de Entrega (Aviso en Slot Reactivo) -->
            <div id="slot-pendientes-pv" style="display: inline-flex;">
              ${pendientesGlobales.length > 0 ? `
                <button type="button" id="btn-pendientes-pv" class="btn" style="height: 42px; padding: 0 10px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border-radius: 8px; font-weight: 700; background: #FEF3C7; border: 1.5px solid #F59E0B; color: #92400E; cursor: pointer; box-shadow: 0 1px 2px rgba(245,158,11,0.2);" title="Tienes ${pendientesGlobales.length} pedido(s) pendiente(s) de entrega física. Clic para ver y confirmar">
                  <span style="font-size: 18px; line-height: 1;">⏳</span>
                  <span style="font-size: 12.5px; font-weight: 800; background: #D97706; color: white; padding: 1px 6px; border-radius: 10px;">${pendientesGlobales.length}</span>
                </button>
              ` : ''}
            </div>

            <!-- Botón Pantalla Completa (Siempre al final) -->
            <button type="button" id="btn-toggle-fullscreen" class="btn" style="width: 42px; height: 42px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; font-weight: 700; background: #ffffff; border: 1.5px solid var(--color-primary, #2D6A4F); color: var(--color-primary, #2D6A4F); cursor: pointer; box-shadow: 0 1px 2px rgba(0,0,0,0.03); transition: all 0.2s ease;" title="Alternar Pantalla Completa">
              <span class="fs-icon" style="display: flex; align-items: center; justify-content: center;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
              </span>
            </button>
          </div>
        </div>
        ${(() => {
          const mantFiltros = store.getConfig('mantenimientoFiltros', null);
          const estadoFiltros = Utils.evaluarEstadoMantenimientoFiltros(mantFiltros);
          const alertaAgua = tanqueVacio || tanqueBajo;
          const alertaFiltros = estadoFiltros.mostrarAlerta;
          if (!alertaAgua && !alertaFiltros) return '';

          const bannerAguaHTML = alertaAgua ? `
            <div id="banner-tanque-bajo-pv" class="pos-alert-banner" style="background: ${tanqueVacio ? '#FEF2F2' : '#FFFBEB'}; border: 1.5px solid ${tanqueVacio ? '#EF4444' : '#F59E0B'}; color: ${tanqueVacio ? '#991B1B' : '#92400E'};">
              <div class="pos-alert-text" style="display: flex; align-items: center; gap: 6px; font-weight: 600;">
                <span style="font-size: 14px; line-height: 1; flex-shrink: 0;">${tanqueVacio ? '🚨' : '⚠️'}</span>
                <span>
                  ${tanqueVacio
                    ? `<strong>Tanque en 0 L:</strong> ${alertaFiltros ? 'Carga cisterna o calibra el tanque.' : (bloquearSinAguaCfg ? 'Las recargas de agua están bloqueadas hasta cargar una cisterna o calibrar el tanque.' : 'Registra la cisterna o calibra el tanque (se pedirá confirmación al facturar recargas).')}`
                    : `<strong>Nivel de agua bajo (${Utils.formatNumber(litrosTanque)} L · ${pctTanque}%):</strong> ${alertaFiltros ? 'Recuerda registrar cisterna.' : 'Recuerda registrar la próxima cisterna o calibrar el tanque.'}`}
                </span>
              </div>
              <button type="button" id="btn-cisterna-rapida-pv" class="pos-alert-btn" style="background: ${tanqueVacio ? '#DC2626' : '#D97706'}; color: #fff;">
                🚛 ${alertaFiltros ? 'Cisterna' : 'Registrar Cisterna'}
              </button>
            </div>
          ` : '';

          const filtUrgente = estadoFiltros.vencido || estadoFiltros.venceHoy;
          const bannerFiltrosHTML = alertaFiltros ? `
            <div id="banner-filtros-pv" class="pos-alert-banner" style="background: ${filtUrgente ? '#FEF2F2' : '#FFFBEB'}; border: 1.5px solid ${filtUrgente ? '#EF4444' : '#F59E0B'}; color: ${filtUrgente ? '#991B1B' : '#92400E'};">
              <div class="pos-alert-text" style="display: flex; align-items: center; gap: 6px; font-weight: 600;">
                <span style="font-size: 14px; line-height: 1; flex-shrink: 0;">${filtUrgente ? '🚨' : '🧪'}</span>
                <span>
                  ${estadoFiltros.vencido
                    ? `<strong>Filtros vencidos (${Math.abs(estadoFiltros.diasRestantes)}d):</strong> Mantenimiento ${estadoFiltros.frecuenciaLabel.toLowerCase()} pend. (${Utils.formatDate(estadoFiltros.proximaFecha)}).`
                    : estadoFiltros.venceHoy
                      ? `<strong>Mantenimiento de filtros HOY:</strong> Vence hoy (${Utils.formatDate(estadoFiltros.proximaFecha)} · ${estadoFiltros.frecuenciaLabel}).`
                      : `<strong>Filtros en ${estadoFiltros.diasRestantes} día${estadoFiltros.diasRestantes === 1 ? '' : 's'}:</strong> Toca el ${Utils.formatDate(estadoFiltros.proximaFecha)} (${estadoFiltros.frecuenciaLabel}).`}
                </span>
              </div>
              <button type="button" id="btn-filtros-rapido-pv" class="pos-alert-btn" style="background: ${filtUrgente ? '#DC2626' : '#D97706'}; color: #fff;">
                🧪 Registrar
              </button>
            </div>
          ` : '';

          return `<div id="pos-alerts-row" class="pos-alerts-row">${bannerAguaHTML}${bannerFiltrosHTML}</div>`;
        })()}
        ${content}
      </form>
    </div>
  `;
  container.innerHTML = formHtml;
  const modal = container;

  const btnFs = modal.querySelector('#btn-toggle-fullscreen');
  if (btnFs) {
    function isFullScreen() {
      return !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement);
    }
    function updateBtnState() {
      const fs = isFullScreen();
      const icon = btnFs.querySelector('.fs-icon');
      if (icon) {
        icon.innerHTML = fs
          ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="M14 10l7-7"/><path d="M10 14l-7 7"/></svg>`
          : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>`;
      }
      btnFs.title = fs ? 'Salir de pantalla completa' : 'Ver a pantalla completa';
      if (fs) {
        btnFs.style.background = '#e8f5e9';
      } else {
        btnFs.style.background = '#ffffff';
      }
    }

    btnFs.addEventListener('click', (e) => {
      e.preventDefault();
      if (!isFullScreen()) {
        const docEl = document.documentElement;
        if (docEl.requestFullscreen) {
          docEl.requestFullscreen().catch(err => console.log('Fullscreen error:', err));
        } else if (docEl.webkitRequestFullscreen) {
          docEl.webkitRequestFullscreen();
        } else if (docEl.mozRequestFullScreen) {
          docEl.mozRequestFullScreen();
        } else if (docEl.msRequestFullscreen) {
          docEl.msRequestFullscreen();
        }
      } else {
        if (document.exitFullscreen) {
          document.exitFullscreen().catch(err => console.log('Exit fullscreen error:', err));
        } else if (document.webkitExitFullscreen) {
          document.webkitExitFullscreen();
        } else if (document.mozCancelFullScreen) {
          document.mozCancelFullScreen();
        } else if (document.msExitFullscreen) {
          document.msExitFullscreen();
        }
      }
    });

    ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange'].forEach(evt => {
      document.addEventListener(evt, updateBtnState, { signal: posSignal });
    });
    updateBtnState();
  }

  const widgetCaudalimetro = modal.querySelector('#widget-caudalimetro-pv');
  if (widgetCaudalimetro) {
    widgetCaudalimetro.addEventListener('click', () => {
      openModalCaudalimetro(todayStr, () => {
        renderNuevaVentaForm(container);
      });
    });
  }

  const btnCajaChicaPV = modal.querySelector('#btn-caja-chica-pv');
  if (btnCajaChicaPV) {
    btnCajaChicaPV.addEventListener('click', () => {
      const fechaSel = modal.querySelector('#input-fecha')?.value || todayStr;
      openModalCajaChica(fechaSel);
    });
  }

  const btnPendientesPV = modal.querySelector('#btn-pendientes-pv');
  if (btnPendientesPV) {
    btnPendientesPV.addEventListener('click', () => {
      openModalPedidosPendientes(() => {
        renderNuevaVentaForm(container);
      });
    });
  }

  const abrirCisternaDesdePV = () => {
    openCisternaModal(null, () => {
      renderNuevaVentaForm(container);
    });
  };

  const btnCisternaRapidaPV = modal.querySelector('#btn-cisterna-rapida-pv');
  if (btnCisternaRapidaPV) {
    btnCisternaRapidaPV.addEventListener('click', abrirCisternaDesdePV);
  }

  const btnFiltrosRapidoPV = modal.querySelector('#btn-filtros-rapido-pv');
  if (btnFiltrosRapidoPV) {
    btnFiltrosRapidoPV.addEventListener('click', () => {
      openMantenimientoFiltrosModal(() => {
        renderNuevaVentaForm(container);
      });
    });
  }

  const badgeDispTanquePV = modal.querySelector('#badge-disp-tanque-pv');
  const actualizarBadgeTanquePV = () => {
    const badge = modal.querySelector('#badge-disp-tanque-pv');
    if (!badge) return;
    const invAct = store.getInventarioActual();
    const cap = parseFloat(invAct.capacidadTanque) || 30000;
    const lit = parseFloat(invAct.litros) || 0;
    const pct = cap > 0 ? Math.round((lit / cap) * 100) : 0;
    const vacio = lit <= 0;
    const bajo = !vacio && pct < 15;
    badge.className = (vacio || bajo) ? 'alert-panel' : 'alert-panel info';
    badge.style.background = vacio ? '#FEF2F2' : (bajo ? '#FFFBEB' : '');
    badge.style.border = vacio ? '1.5px solid #EF4444' : (bajo ? '1.5px solid #F59E0B' : '');
    badge.style.color = vacio ? '#B91C1C' : (bajo ? '#92400E' : '');
    badge.style.cursor = (vacio || bajo) ? 'pointer' : '';
    badge.title = vacio
      ? 'Tanque vacío (0 L) - Clic para registrar cisterna'
      : (bajo ? `Nivel bajo (${pct}%) - Clic para registrar cisterna` : 'Litros de agua disponibles en tanque');
    badge.innerHTML = `
      <span style="font-size: 14px;">${vacio ? '⚠️ Tanque:' : (bajo ? '⚠️ Disp:' : '💧 Disp:')}</span>
      <strong style="font-size: 16px; margin-left: 2px;">${Utils.formatNumber(lit)} L${bajo ? ` (${pct}%)` : ''}</strong>
    `;
    badge.dataset.alertLow = (vacio || bajo) ? '1' : '0';
  };
  if (badgeDispTanquePV) {
    badgeDispTanquePV.dataset.alertLow = (tanqueVacio || tanqueBajo) ? '1' : '0';
    badgeDispTanquePV.addEventListener('click', () => {
      if (badgeDispTanquePV.dataset.alertLow === '1') {
        abrirCisternaDesdePV();
      }
    });
  }

  function sincronizarPreciosBsEnCarrito(tasaActual) {
    const t = parseFloat(tasaActual) || getTasaActual();
    carrito.forEach(item => {
      if (!item || item.esCortesia || item.precioUnitario === 0) return;
      if (item.monedaOriginal === 'VES' || item.monedaOriginal === 'Bs') {
        const base = parseFloat(item.precioBase) || 0;
        item.precioUnitario = t > 0 ? (base / t) : 0;
        item.subtotal = item.cantidad * item.precioUnitario;
      }
    });
  }
  
  function parseTasaValue(valStr) {
    if (typeof valStr === 'number') return valStr;
    if (!valStr) return 0;
    let s = String(valStr).trim().replace(/\s+/g, '');
    if (s.includes('.') && s.includes(',')) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else if (s.includes(',')) {
      s = s.replace(',', '.');
    }
    const num = parseFloat(s);
    return isNaN(num) ? 0 : num;
  }

  function getTasaActual() {
    const el = modal.querySelector('#input-tasa');
    const val = el ? parseTasaValue(el.value) : 0;
    return val > 0 ? val : (store.getConfig('tasaCambio') || 40.00);
  }

  const inputTasa = modal.querySelector('#input-tasa');
  if (inputTasa) {
    inputTasa.addEventListener('focus', () => {
      inputTasa.select();
    });

    inputTasa.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        inputTasa.blur();
      }
    });

    inputTasa.addEventListener('input', () => {
      const val = parseTasaValue(inputTasa.value);
      if (val > 0) {
        store.setConfig('tasaCambio', val);
        sincronizarPreciosBsEnCarrito(val);
        if (typeof renderPosFichas === 'function') {
          renderPosFichas();
        }
        if (typeof renderCarrito === 'function') {
          renderCarrito();
        }
      }
    });

    inputTasa.addEventListener('blur', () => {
      const val = parseTasaValue(inputTasa.value);
      if (val > 0) {
        store.setConfig('tasaCambio', val);
        inputTasa.value = Utils.formatNumber(val, true);
        sincronizarPreciosBsEnCarrito(val);
        if (typeof renderPosFichas === 'function') {
          renderPosFichas();
        }
        if (typeof renderCarrito === 'function') {
          renderCarrito();
        }
        if (typeof actualizarInfoPagos === 'function') {
          actualizarInfoPagos();
        }
      } else {
        const fallback = store.getConfig('tasaCambio') || 40.00;
        inputTasa.value = Utils.formatNumber(fallback, true);
      }
    });
  }
  
  function abrirModalPagoIncompleto({
    totalUSD,
    totalBs,
    totalPagadoUSD,
    totalPagadoBs,
    faltaUSD,
    faltaBs,
    clienteIdActual,
    pagos,
    onConfirmarCredito
  }) {
    let currentCid = clienteIdActual || null;
    let currentCliente = currentCid ? store.getById('clientes', currentCid) : null;

    function renderModalBody() {
      return `
        <div style="font-family: inherit; color: var(--color-text-main, #0F172A);">
          <div style="background: #FEF2F2; border: 1.5px solid #FCA5A5; border-radius: 8px; padding: 10px 14px; margin-bottom: 16px; display: flex; align-items: center; gap: 10px;">
            <span style="font-size: 22px;">⚠️</span>
            <div style="font-size: 13px; color: #991B1B; line-height: 1.35;">
              <strong>El pago ingresado no cubre el total de la venta.</strong><br/>
              Puedes enviar la diferencia a <strong>Crédito</strong> asignando un cliente para su posterior abono, o cancelar el registro.
            </div>
          </div>

          <!-- Tarjetas de resumen de montos -->
          <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 18px;">
            <div style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px; text-align: center;">
              <div style="font-size: 10.5px; font-weight: 700; color: #64748B; text-transform: uppercase;">Total Venta</div>
              <div style="font-size: 15.5px; font-weight: 800; color: #0F172A; margin-top: 2px;">${Utils.formatCurrency(totalUSD)}</div>
              <div style="font-size: 10px; color: #64748B;">Bs ${Utils.formatNumber(totalBs, true)}</div>
            </div>
            <div style="background: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 8px; padding: 10px; text-align: center;">
              <div style="font-size: 10.5px; font-weight: 700; color: #166534; text-transform: uppercase;">Abonado Hoy</div>
              <div style="font-size: 15.5px; font-weight: 800; color: #15803D; margin-top: 2px;">${Utils.formatCurrency(totalPagadoUSD)}</div>
              <div style="font-size: 10px; color: #166534;">Bs ${Utils.formatNumber(totalPagadoBs, true)}</div>
            </div>
            <div style="background: #FEF2F2; border: 1.5px solid #F87171; border-radius: 8px; padding: 10px; text-align: center;">
              <div style="font-size: 10.5px; font-weight: 700; color: #991B1B; text-transform: uppercase;">Resta (A Crédito)</div>
              <div style="font-size: 15.5px; font-weight: 800; color: #DC2626; margin-top: 2px;">${Utils.formatCurrency(faltaUSD)}</div>
              <div style="font-size: 10px; color: #DC2626; font-weight: 700;">Bs ${Utils.formatNumber(faltaBs, true)}</div>
            </div>
          </div>

          <!-- Área dinámica de Selección de Cliente -->
          <div id="pago-incompleto-cliente-area">
            ${currentCliente ? `
              <div style="background: #EFF6FF; border: 1.5px solid #93C5FD; border-radius: 8px; padding: 14px; margin-bottom: 16px;">
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;">
                  <span style="font-size: 11px; font-weight: 700; color: #1E40AF; text-transform: uppercase;">👤 Cliente Asignado</span>
                  <button type="button" id="btn-cambiar-cliente-inc" class="btn btn-sm btn-outline" style="font-size: 11px; padding: 2px 7px;">
                    🔄 Cambiar Cliente
                  </button>
                </div>
                <div style="font-size: 15px; font-weight: 800; color: #1E293B;">
                  ${Utils.escapeHtml(currentCliente.nombre)}
                </div>
                <div style="font-size: 12px; color: #64748B; margin-top: 2px;">
                  ${currentCliente.telefono ? `📞 ${Utils.escapeHtml(currentCliente.telefono)}` : ''} 
                  ${currentCliente.rif ? `| RIF: ${Utils.escapeHtml(currentCliente.rif)}` : ''}
                </div>
                <div style="margin-top: 10px; font-size: 12px; color: #1E3A8A; background: #DBEAFE; border-radius: 6px; padding: 8px 10px; line-height: 1.4;">
                  ℹ️ Se registrará el cobro de <strong>${Utils.formatCurrency(totalPagadoUSD)}</strong> en caja y la diferencia de <strong style="color: #DC2626;">${Utils.formatCurrency(faltaUSD)}</strong> (Bs ${Utils.formatNumber(faltaBs, true)}) quedará en la cuenta de crédito de este cliente.
                </div>
              </div>
            ` : `
              <div style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 14px; margin-bottom: 16px;">
                <div style="font-size: 12.5px; font-weight: 700; color: #334155; margin-bottom: 8px;">
                  👤 Para registrar la diferencia a Crédito, debes asignar un cliente:
                </div>
                
                <div style="position: relative; margin-bottom: 12px;">
                  <input type="text" id="input-buscar-cliente-inc" class="form-control" placeholder="🔍 Escribe para buscar cliente (nombre, teléfono o RIF)..." style="width: 100%; height: 38px; font-size: 12.5px;" autocomplete="off" />
                  <div id="dropdown-clientes-inc" style="display: none; position: absolute; top: 40px; left: 0; right: 0; background: #ffffff; border: 1.5px solid var(--color-primary, #2D6A4F); border-radius: 6px; max-height: 180px; overflow-y: auto; z-index: 1050; box-shadow: 0 4px 12px rgba(0,0,0,0.15);"></div>
                </div>

                <div style="display: flex; align-items: center; justify-content: center; gap: 8px; margin: 10px 0;">
                  <div style="flex: 1; height: 1px; background: #CBD5E1;"></div>
                  <span style="font-size: 10.5px; color: #64748B; font-weight: 700;">O REGISTRA UNO NUEVO</span>
                  <div style="flex: 1; height: 1px; background: #CBD5E1;"></div>
                </div>

                <button type="button" id="btn-crear-cliente-inc" class="btn btn-outline" style="width: 100%; font-size: 12.5px; font-weight: 700; padding: 7px; display: flex; align-items: center; justify-content: center; gap: 6px; border-color: var(--color-primary, #2D6A4F); color: var(--color-primary, #2D6A4F);">
                  <span style="font-size: 15px;">➕</span> Crear Ficha de (+Nuevo Cliente)
                </button>
              </div>
            `}
          </div>

          <!-- Botones de Acción -->
          <div style="display: flex; gap: 10px; justify-content: flex-end; align-items: center; border-top: 1px solid var(--color-border); padding-top: 14px; margin-top: 10px;">
            <button type="button" id="btn-cancelar-inc" class="btn btn-secondary" style="font-size: 13px;">
              Cancelar Registro
            </button>
            <button type="button" id="btn-confirmar-credito-inc" class="btn btn-success" ${!currentCliente ? 'disabled style="font-size: 13px; font-weight: 700; opacity: 0.5; cursor: not-allowed;"' : 'style="font-size: 13px; font-weight: 700;"'}>
              ✅ Enviar ${Utils.formatCurrency(faltaUSD)} a Crédito
            </button>
          </div>
        </div>
      `;
    }

    openModal({
      title: '⚠️ Pago Incompleto - Enviar a Crédito',
      content: renderModalBody(),
      showFooter: false
    });

    const overlayModal = document.querySelector('.modal-overlay.active') || document.body;
    attachEvents(overlayModal);

    function attachEvents(root) {
      const btnCancel = root.querySelector('#btn-cancelar-inc');
      if (btnCancel) {
        btnCancel.addEventListener('click', () => {
          closeModal();
        });
      }

      const btnConfirmar = root.querySelector('#btn-confirmar-credito-inc');
      if (btnConfirmar && currentCliente) {
        btnConfirmar.addEventListener('click', () => {
          const cidToConfirm = currentCliente.id;
          closeModal();
          if (typeof onConfirmarCredito === 'function') {
            onConfirmarCredito(cidToConfirm);
          }
        });
      }

      const btnCambiar = root.querySelector('#btn-cambiar-cliente-inc');
      if (btnCambiar) {
        btnCambiar.addEventListener('click', () => {
          currentCid = null;
          currentCliente = null;
          refreshView();
        });
      }

      const btnCrear = root.querySelector('#btn-crear-cliente-inc');
      if (btnCrear) {
        btnCrear.addEventListener('click', () => {
          openClienteModal(null, (nuevo) => {
            if (nuevo && nuevo.id) {
              abrirModalPagoIncompleto({
                totalUSD,
                totalBs,
                totalPagadoUSD,
                totalPagadoBs,
                faltaUSD,
                faltaBs,
                clienteIdActual: nuevo.id,
                pagos,
                onConfirmarCredito
              });
            }
          });
        });
      }

      const inputBuscar = root.querySelector('#input-buscar-cliente-inc');
      const dropdownResultados = root.querySelector('#dropdown-clientes-inc');
      if (inputBuscar && dropdownResultados) {
        inputBuscar.addEventListener('input', () => {
          const val = inputBuscar.value.toLowerCase().trim();
          if (!val) {
            dropdownResultados.style.display = 'none';
            dropdownResultados.innerHTML = '';
            return;
          }
          const allClis = store.getAll('clientes') || [];
          const matches = allClis.filter(c => 
            (c.nombre && c.nombre.toLowerCase().includes(val)) ||
            (c.telefono && c.telefono.toLowerCase().includes(val)) ||
            (c.rif && c.rif.toLowerCase().includes(val))
          ).slice(0, 10);

          if (matches.length === 0) {
            dropdownResultados.style.display = 'block';
            dropdownResultados.innerHTML = '<div style="padding: 10px; font-size: 12px; color: #64748B; text-align: center;">No se encontraron clientes coincidentes</div>';
            return;
          }

          dropdownResultados.style.display = 'block';
          dropdownResultados.innerHTML = matches.map(c => `
            <div class="opcion-cliente-inc" data-id="${c.id}" style="padding: 8px 12px; cursor: pointer; border-bottom: 1px solid #F1F5F9; display: flex; justify-content: space-between; align-items: center; transition: background 0.15s;" onmouseover="this.style.background='#F8FAFC'" onmouseout="this.style.background='white'">
              <div>
                <strong style="font-size: 12.5px; color: #1E293B;">${Utils.escapeHtml(c.nombre)}</strong>
                <div style="font-size: 11px; color: #64748B;">${c.telefono || c.rif || 'Sin teléfono'}</div>
              </div>
              <span style="font-size: 11px; font-weight: 700; color: var(--color-primary, #2D6A4F);">Seleccionar 👉</span>
            </div>
          `).join('');

          dropdownResultados.querySelectorAll('.opcion-cliente-inc').forEach(item => {
            item.addEventListener('click', () => {
              const cid = item.dataset.id;
              currentCid = cid;
              currentCliente = store.getById('clientes', cid);
              refreshView();
            });
          });
        });
      }
    }

    function refreshView() {
      const body = document.querySelector('.modal-body');
      if (body) {
        body.innerHTML = renderModalBody();
        attachEvents(body);
      }
    }
  }

  modal.querySelector('#btn-save-venta-home').addEventListener('click', () => {
    const overlay = modal;
    const checkDeliv = modal.querySelector('#check-delivery');
    const selectTipoTarifa = modal.querySelector('#tipo-tarifa-delivery');
    const inputDeliv = modal.querySelector('#monto-delivery');
    const cantDeliv = modal.querySelector('#cant-delivery');
    const repDeliv = modal.querySelector('#repartidor-delivery');
    let delivValue = parseFloat(inputDeliv ? inputDeliv.value : 0) || 0;
    let cantValue = parseInt(cantDeliv ? cantDeliv.value : 1) || 1;
    const isDelivActive = !!(checkDeliv && checkDeliv.checked);
    const montoDelivery = isDelivActive ? (delivValue * cantValue) : 0;
    const isSoloDelivery = (carrito.length === 0 && isDelivActive && montoDelivery > 0);

    let deliveryTipo = null;
    let deliveryTipoNombre = null;
    if (isDelivActive && selectTipoTarifa) {
      deliveryTipo = selectTipoTarifa.value;
      const opt = selectTipoTarifa.options[selectTipoTarifa.selectedIndex];
      deliveryTipoNombre = opt ? opt.textContent.replace(/^[\s📍🚗🚚]+/, '').split('($')[0].trim() : 'Local';
    }

    if (carrito.length === 0 && !isSoloDelivery) {
      showToast('Debe añadir al menos un producto o activar un servicio de Delivery', 'error');
      return;
    }

      const form = overlay.querySelector('#form-venta');
      const fd = new FormData(form);
      let clienteId = fd.get('clienteId') || hiddenId?.value || searchInput?.dataset?.id || null;
      if (!clienteId && searchInput && searchInput.value.trim()) {
        const val = searchInput.value.toLowerCase().trim();
        const allClients = store.getAll('clientes');
        const match = allClients.find(c => 
          c.nombre.toLowerCase().trim() === val || 
          (c.rif && c.rif.toLowerCase().trim() === val)
        );
        if (match) {
          clienteId = match.id;
        }
      }

      const tipo = fd.get('tipo') || 'contado';
      const isSinCobro = isTipoSinCobro(tipo);

      if (tipo === 'credito' && !clienteId) {
        showToast('Debe seleccionar o registrar un cliente para realizar una venta a Crédito', 'warning');
        return;
      }

      // 🛑 Validación de stock para productos físicos
      const allTiposStock = store.getConfig('tiposBotellon') || [];
      for (const item of carrito) {
        if (item.categoria === 'producto' && item.tipoBotellonId) {
          const prod = allTiposStock.find(p => String(p.id) === String(item.tipoBotellonId));
          if (prod && prod.stock !== undefined && prod.stock !== null) {
            const stockActual = parseInt(prod.stock) || 0;
            if (stockActual <= 0) {
              showToast(`El producto "${item.nombre}" está agotado y no puede ser procesado`, 'error');
              return;
            }
            if (item.cantidad > stockActual) {
              showToast(`Stock insuficiente para "${item.nombre}". Pedido: ${item.cantidad}, Disponible: ${stockActual}`, 'error');
              return;
            }
          }
        }
      }

      const { totalUSD, totalBs } = calcularTotalesVenta();
      let totalVenta = isSinCobro ? 0 : totalUSD;
      let totalBotellones = 0;
      let totalLitros = 0;

      carrito.forEach(item => {
        if (item.categoria !== 'producto') {
          totalBotellones += item.cantidad;
          totalLitros += item.litros;
        } else if (item.esBotellonFisico && item.aguaCortesia) {
          totalBotellones += item.cantidad;
          totalLitros += (item.litros || (item.cantidad * (item.litrosAguaPorUnidad || 20)));
        }
      });

      const litrosMermaLavado = store.calcularMermaLavado ? store.calcularMermaLavado(totalLitros) : Utils.calcularMermaLavado(totalLitros);
      const totalSalidaAgua = Math.round((totalLitros + litrosMermaLavado) * 1000) / 1000;

      const verificarBloqueoEstrictoAgua = () => {
        if (totalSalidaAgua <= 0 || store.getConfig('bloquearVentaSinAgua') !== true) return false;
        const litrosDisp = parseFloat(store.getInventarioActual().litros) || 0;
        if (litrosDisp >= totalSalidaAgua) return false;
        showToast(
          litrosDisp <= 0
            ? `🔒 Tanque vacío (0 L). Registra una cisterna o calibra el tanque para despachar ${Utils.formatNumber(totalSalidaAgua)} L.`
            : `🔒 Agua insuficiente en tanque (${Utils.formatNumber(litrosDisp)} L disponibles vs ${Utils.formatNumber(totalSalidaAgua)} L requeridos).`,
          'error'
        );
        return true;
      };

      // 🔒 Bloqueo estricto temprano si está activado y el tanque no tiene litros suficientes
      if (verificarBloqueoEstrictoAgua()) return;

      const pagos = [];
      let totalPagadoUSD = 0;
      let totalPagadoBs = 0;
      let saldoFavorUsado = 0;
      if (tipo === 'contado') {
        const tasaActual = getTasaActual();
        overlay.querySelectorAll('.pago-row').forEach(row => {
          const metodo = row.querySelector('.pago-metodo').value;
          const rawMonto = row.querySelector('.pago-monto').value || '0';
          const inputMonto = parseFloat(rawMonto.replace(',', '.')) || 0;
          const isUsd = isUsdMethod(metodo);
          const montoUSD = isUsd ? inputMonto : (tasaActual > 0 ? inputMonto / tasaActual : 0);
          const montoBs = isUsd ? (inputMonto * tasaActual) : inputMonto;
          
          if (metodo === 'saldo_favor') {
            saldoFavorUsado += montoUSD;
          }

          const refEl = row.querySelector('.pago-referencia');
          const telEl = row.querySelector('.pago-telefono');
          const referencia = refEl && refEl.value ? refEl.value.trim() : null;
          const telefono = telEl && telEl.value ? telEl.value.trim() : null;
          
          if (montoUSD > 0) {
            const pagoItem = { metodo, monto: montoUSD, referencia };
            if (telefono) pagoItem.telefono = telefono;
            pagos.push(pagoItem);
            totalPagadoUSD += montoUSD;
            totalPagadoBs += montoBs;
          }
        });

        if (saldoFavorUsado > 0) {
          if (!clienteId) {
            showToast('Debe seleccionar un cliente para pagar con Saldo a Favor', 'error');
            return;
          }
          const saldoNeto = store.getSaldoNetoCliente ? store.getSaldoNetoCliente(clienteId) : 0;
          const saldoFavorDisponible = saldoNeto < 0 ? Math.abs(saldoNeto) : 0;
          if (saldoFavorUsado > (saldoFavorDisponible + 0.01)) {
            showToast(`El cliente solo dispone de ${Utils.formatCurrency(saldoFavorDisponible)} de saldo a favor`, 'error');
            return;
          }
        }
        
        // Margen de tolerancia inteligente para redondear en Bs o $
        const faltaUSD = totalUSD - totalPagadoUSD;
        const faltaBs = totalBs - totalPagadoBs;
        if (faltaUSD > 0.03 && faltaBs > 1.00) {
          abrirModalPagoIncompleto({
            totalUSD,
            totalBs,
            totalPagadoUSD,
            totalPagadoBs,
            faltaUSD,
            faltaBs,
            clienteIdActual: clienteId,
            pagos,
            onConfirmarCredito: (cidConfirmado) => {
              const cliObj = store.getById('clientes', cidConfirmado);
              if (cliObj) {
                const sInp = modal.querySelector('#search-cliente-input');
                const hInp = modal.querySelector('#hidden-cliente-id');
                if (sInp) {
                  sInp.value = cliObj.nombre;
                  sInp.dataset.id = cliObj.id;
                }
                if (hInp) hInp.value = cliObj.id;
                actualizarBalanceBadge();
              }
              validarAguaYEjecutarVenta({
                tipoFinal: 'credito',
                clienteIdFinal: cidConfirmado,
                pagosFinales: pagos,
                totalPagadoUSDFinal: totalPagadoUSD,
                faltaUSDFinal: faltaUSD
              });
            }
          });
          return;
        }
      }

      validarAguaYEjecutarVenta({
        tipoFinal: tipo,
        clienteIdFinal: clienteId,
        pagosFinales: pagos,
        totalPagadoUSDFinal: totalPagadoUSD,
        faltaUSDFinal: 0
      });

      function validarAguaYEjecutarVenta(params) {
        if (verificarBloqueoEstrictoAgua()) return;
        if (totalSalidaAgua > 0) {
          const litrosDisp = parseFloat(store.getInventarioActual().litros) || 0;
          if (litrosDisp < totalSalidaAgua) {
            const sinAgua = litrosDisp <= 0;
            openModal({
              title: sinAgua ? '⚠️ Tanque Vacío (0 L)' : '⚠️ Agua Insuficiente en Tanque',
              content: `
                <div style="padding: 8px 0; font-size: 13.5px; line-height: 1.5;">
                  <div style="background: #FEF2F2; border: 1.5px solid #FCA5A5; border-radius: 8px; padding: 12px; margin-bottom: 12px; color: #991B1B;">
                    El sistema indica <strong>${Utils.formatNumber(litrosDisp)} L</strong> disponibles en tanque, pero este pedido requiere <strong>${Utils.formatNumber(totalSalidaAgua)} L</strong> (incluyendo merma de lavado).
                  </div>
                  <p style="margin-bottom: 8px; color: var(--color-text-secondary);">
                    ¿Deseas facturar esta operación de todas formas? Recuerda <strong>registrar la cisterna o avisar al supervisor</strong> para calibrar el tanque.
                  </p>
                  <p style="margin: 0; font-size: 12px; color: #64748B;">
                    ℹ️ <em>Los productos físicos que no incluyen agua (forros, tapas, dispensadores, etc.) no se ven afectados por esta alerta.</em>
                  </p>
                </div>
              `,
              saveLabel: 'Sí, Facturar de Todas Formas',
              onSave: () => {
                closeModal();
                ejecutarRegistroVenta(params);
              }
            });
            return;
          }
        }
        ejecutarRegistroVenta(params);
      }

      function ejecutarRegistroVenta({
        tipoFinal,
        clienteIdFinal,
        pagosFinales,
        totalPagadoUSDFinal,
        faltaUSDFinal
      }) {
        const inputFecha = fd.get('fecha');
        let fechaRegistro = Utils.nowISO();
        if (inputFecha !== Utils.todayISO()) {
            fechaRegistro = new Date(inputFecha + 'T12:00:00').toISOString();
        }
        
        let repartidorId = null;
        let repartidorNombre = null;
        if (isDelivActive && repDeliv && repDeliv.value) {
          repartidorId = repDeliv.value;
          const repObj = (store.getConfig('repartidores') || []).find(r => r.id === repartidorId);
          if (repObj) repartidorNombre = repObj.nombre;
        }

        const checkPendiente = modal.querySelector('#check-pendiente-entrega');
        const isPendiente = !!(checkPendiente && checkPendiente.checked);
        const estadoEntrega = isPendiente ? 'pendiente' : 'entregado';
        
        const tasaCambio = getTasaActual();
        store.setConfig('tasaCambio', tasaCambio); // memorizar

        const isSinCobroFinal = isTipoSinCobro(tipoFinal);
        const totalVenta = isSinCobroFinal ? 0 : totalUSD;

        let detallesFinales = [];
        if (isSoloDelivery) {
          const tipoLabel = deliveryTipoNombre ? ` - ${deliveryTipoNombre}` : '';
          detallesFinales = [{
            id: 'delivery_servicio',
            tipoBotellonId: 'delivery',
            nombre: `Servicio de Delivery${tipoLabel} (${cantValue} viaje${cantValue > 1 ? 's' : ''})`,
            cantidad: cantValue,
            precioUnitario: isSinCobroFinal ? 0 : delivValue,
            subtotal: isSinCobroFinal ? 0 : montoDelivery,
            categoria: 'servicio',
            litros: 0
          }];
        } else {
          sincronizarPreciosBsEnCarrito(tasaCambio);
          detallesFinales = carrito.map(it => ({
            ...it,
            precioUnitario: isSinCobroFinal ? 0 : it.precioUnitario,
            subtotal: isSinCobroFinal ? 0 : it.subtotal
          }));
        }

        const venta = {
          id: Utils.generateId(),
          tasa: tasaCambio,
          clienteId: clienteIdFinal,
          detalles: detallesFinales,
          botellones: totalBotellones,
          litrosTotales: totalLitros,
          litrosMermaLavado,
          litrosSalidaTanque: totalSalidaAgua,
          delivery: isSinCobroFinal ? 0 : montoDelivery,
          deliveryCant: isDelivActive && !isSinCobroFinal ? cantValue : 0,
          deliveryTipo: isDelivActive && !isSinCobroFinal ? deliveryTipo : null,
          deliveryTipoNombre: isDelivActive && !isSinCobroFinal ? deliveryTipoNombre : null,
          repartidorId: isSinCobroFinal ? null : repartidorId,
          repartidorNombre: isSinCobroFinal ? null : repartidorNombre,
          estadoEntrega,
          fechaEntrega: isPendiente ? null : Utils.nowISO(),
          total: totalVenta,
          tipo: tipoFinal,
          pagos: isSinCobroFinal ? [] : pagosFinales,
          fecha: fechaRegistro
        };

        store.save('ventas', venta);
        
        // Descontar inventario de agua (agua despachada + merma de lavado)
        const inv = store.getInventarioActual();
        inv.litros = Math.max(0, inv.litros - totalSalidaAgua);
        store.setConfig('inventario', inv);

        // Descontar inventario de productos físicos
        const allTipos = store.getConfig('tiposBotellon') || [];
        let tiposActualizados = false;
        carrito.forEach(item => {
          if (item.categoria === 'producto' && item.tipoBotellonId) {
            const pIdx = allTipos.findIndex(p => p.id === item.tipoBotellonId);
            if (pIdx !== -1) {
              allTipos[pIdx].stock = Math.max(0, (allTipos[pIdx].stock || 0) - item.cantidad);
              tiposActualizados = true;
            }
          }
        });
        if (tiposActualizados) {
          store.setConfig('tiposBotellon', allTipos);
        }

        if (tipoFinal === 'convenio') {
          showToast('Convenio registrado con éxito ($0.00)', 'success');
        } else if (tipoFinal === 'garantia') {
          showToast('Garantía por reposición registrada ($0.00)', 'success');
        } else if (tipoFinal === 'cortesia') {
          showToast('Cortesía registrada con éxito ($0.00)', 'success');
        } else if (tipoFinal === 'credito') {
          // Si hubo pago inicial parcial hoy, registrar los abonos correspondientes para la caja
          if (totalPagadoUSDFinal > 0 && pagosFinales && pagosFinales.length > 0) {
            pagosFinales.forEach(p => {
              const pMonto = parseFloat(p.monto) || 0;
              if (pMonto > 0) {
                const abonoItem = {
                  id: Utils.generateId(),
                  ventaId: venta.id,
                  clienteId: clienteIdFinal,
                  monto: Math.round(pMonto * 100) / 100,
                  metodo: p.metodo || 'pago_movil',
                  tasa: tasaCambio,
                  referencia: p.referencia || 'Abono inicial de venta a crédito',
                  telefono: p.telefono || null,
                  fecha: fechaRegistro
                };
                store.save('abonos', abonoItem);
              }
            });
            const cliNom = store.getById('clientes', clienteIdFinal)?.nombre || 'el cliente';
            showToast(`✅ Venta a crédito registrada: ${Utils.formatCurrency(totalPagadoUSDFinal)} cobrado en caja y ${Utils.formatCurrency(faltaUSDFinal)} pendiente de ${cliNom}`, 'success');
          } else {
            showToast('📋 Venta a crédito registrada con éxito', 'success');
          }
        } else if (clienteIdFinal && totalPagadoUSDFinal > totalVenta) {
          const excedente = totalPagadoUSDFinal - totalVenta;
          if (excedente >= 0.01) {
            const abono = {
              id: Utils.generateId(),
              ventaId: venta.id,
              clienteId: clienteIdFinal,
              monto: Math.round(excedente * 100) / 100,
              metodo: pagosFinales[0]?.metodo || 'efectivo_usd',
              tasa: tasaCambio,
              esExcedenteVenta: true,
              referencia: 'Excedente de venta',
              telefono: pagosFinales[0]?.telefono || null,
              fecha: fechaRegistro
            };
            store.save('abonos', abono);
            showToast(`Venta registrada y abono de ${Utils.formatCurrency(excedente)} acreditado`, 'success');
          } else {
            showToast(isSoloDelivery ? '🛵 Servicio de Delivery registrado con éxito' : 'Venta registrada con éxito', 'success');
          }
        } else {
          showToast(isSoloDelivery ? '🛵 Servicio de Delivery registrado con éxito' : 'Venta registrada con éxito', 'success');
        }

        syncToCloud();

        // Reset delivery FIRST before clearing cart
        const checkDelivery = modal.querySelector('#check-delivery');
        if (checkDelivery) {
          checkDelivery.checked = false;
          const contDeliv = modal.querySelector('#container-monto-delivery');
          if (contDeliv) contDeliv.style.display = 'none';
          const inputDeliv = modal.querySelector('#monto-delivery');
          if (inputDeliv) inputDeliv.value = '0.00';
          const cDeliv = modal.querySelector('#cant-delivery');
          if (cDeliv) cDeliv.value = '1';
          const rDeliv = modal.querySelector('#repartidor-delivery');
          if (rDeliv) rDeliv.value = '';
          const cPend = modal.querySelector('#check-pendiente-entrega');
          if (cPend) cPend.checked = false;
          const selTarifa = modal.querySelector('#tipo-tarifa-delivery');
          if (selTarifa) selTarifa.selectedIndex = 0;
        }

        // Reset form for continuous selling
        carrito.length = 0;
        renderCarrito();

        // Reset client search and badges
        modal.querySelector('#search-cliente-input').value = '';
        modal.querySelector('#search-cliente-input').dataset.id = '';
        const hId = modal.querySelector('#hidden-cliente-id');
        if (hId) hId.value = '';
        actualizarBalanceBadge();

        // Reset fichas, badge del tanque y stock en pantalla
        if (typeof renderPosFichas === 'function') {
          renderPosFichas();
        }
        actualizarBadgeTanquePV();
        if (typeof actualizarBadgesFichas === 'function') {
          actualizarBadgesFichas();
        }

        // Reset condition to Contado and clear credit banner
        modal.querySelector('input[name="tipo"][value="contado"]').checked = true;
        modal.querySelector('#seccion-pagos').style.display = 'block';
        const seccionInfoCreditoEl = modal.querySelector('#seccion-info-credito');
        if (seccionInfoCreditoEl) {
          seccionInfoCreditoEl.style.display = 'none';
          seccionInfoCreditoEl.innerHTML = '';
        }

        // Reset payment rows & reference inputs
        const extraPagos = modal.querySelectorAll('.pago-row:not(:first-child)');
        extraPagos.forEach(r => r.remove());

        const firstMetodo = modal.querySelector('.pago-metodo');
        if (firstMetodo) firstMetodo.value = 'punto';
        const firstMonto = modal.querySelector('.pago-monto');
        if (firstMonto) firstMonto.value = '0.00';

        modal.querySelectorAll('.pago-referencia').forEach(input => { input.value = ''; });
        modal.querySelectorAll('.pago-telefono').forEach(input => { input.value = ''; });
        modal.querySelectorAll('.pago-ref-container').forEach(cont => { cont.style.display = 'none'; });

        actualizarPagosAutom(0, 0);
        if (typeof actualizarInfoCredito === 'function') {
          actualizarInfoCredito();
        }

        // Refrescar historial
        if (typeof renderVentasTable === 'function') {
          renderVentasTable();
        }
      }
    });

  const carritoContainer = modal.querySelector('#carrito-container');
  const carritoTbody = modal.querySelector('#carrito-tbody');
  const totalDisplay = modal.querySelector('#total-venta');
  const diffPanel = modal.querySelector('#pago-diff-panel');
  const diffMonto = modal.querySelector('#pago-diff-monto');
  
  function isTipoSinCobro(tipoVal) {
    return tipoVal === 'convenio' || tipoVal === 'garantia' || tipoVal === 'cortesia';
  }

  function calcularTotalesVenta() {
    const currentTipo = modal.querySelector('input[name="tipo"]:checked')?.value || 'contado';
    const tasa = getTasaActual();

    if (isTipoSinCobro(currentTipo)) {
      return { tasa, totalUSD: 0, totalBs: 0 };
    }

    let totalUSD = 0;
    let totalBs = 0;

    carrito.forEach(item => {
      if (item.esCortesia || item.precioUnitario === 0) return;
      if (item.monedaOriginal === 'VES' || item.monedaOriginal === 'Bs') {
        const itemBs = item.cantidad * item.precioBase;
        totalBs += itemBs;
        totalUSD += (tasa > 0 ? (itemBs / tasa) : 0);
      } else {
        const itemUSD = item.cantidad * item.precioUnitario;
        totalUSD += itemUSD;
        totalBs += (itemUSD * tasa);
      }
    });

    // Sumar delivery si no es sin cobro
    const checkDelivery = modal.querySelector('#check-delivery');
    const inputDeliv = modal.querySelector('#monto-delivery');
    const cantDeliv = modal.querySelector('#cant-delivery');
    if (checkDelivery && checkDelivery.checked && inputDeliv) {
      let dVal = parseFloat(inputDeliv.value) || 0;
      let cVal = parseInt(cantDeliv ? cantDeliv.value : 1) || 1;
      let delivUSD = dVal * cVal;
      totalUSD += delivUSD;
      totalBs += delivUSD * tasa;
    }

    return {
      tasa,
      totalUSD,
      totalBs: +(Math.round(totalBs + "e+2") + "e-2")
    };
  }

  function renderCarrito() {
    const checkDelivery = modal.querySelector('#check-delivery');
    const inputDeliv = modal.querySelector('#monto-delivery');
    const cantDeliv = modal.querySelector('#cant-delivery');
    const isDelivChecked = !!(checkDelivery && checkDelivery.checked);
    let delivMontoTotal = 0;
    if (isDelivChecked && inputDeliv) {
      const dVal = parseFloat(inputDeliv.value) || 0;
      const cVal = parseInt(cantDeliv ? cantDeliv.value : 1) || 1;
      delivMontoTotal = dVal * cVal;
    }

    const btnVaciar = modal.querySelector('#btn-vaciar-carrito');
    if (btnVaciar) {
      btnVaciar.style.display = (carrito.length > 0) ? 'inline-flex' : 'none';
      if (!btnVaciar._hasListener) {
        btnVaciar._hasListener = true;
        btnVaciar.addEventListener('click', () => {
          if (carrito.length === 0) return;
          openModal({
            title: 'Vaciar Pedido',
            content: `
              <div style="text-align: center; padding: 10px 0;">
                <div style="font-size: 36px; margin-bottom: 8px;">🗑️</div>
                <p style="font-size: 14.5px; font-weight: 700; color: #1E293B; margin-bottom: 6px;">¿Desea vaciar todos los productos del pedido?</p>
                <p style="font-size: 12px; color: var(--color-text-secondary); margin: 0;">Se quitarán los productos agregados a la lista actual.</p>
              </div>
            `,
            saveLabel: 'Sí, vaciar',
            onSave: () => {
              carrito.length = 0;
              closeModal();
              renderCarrito();
              actualizarBadgesFichas();
            }
          });
        });
      }
    }

    if (carrito.length === 0) {
      if (isDelivChecked && delivMontoTotal > 0) {
        const { totalUSD, totalBs } = calcularTotalesVenta();
        const selTarifaEl = modal.querySelector('#tipo-tarifa-delivery');
        let selTarifaNombre = 'Local';
        if (selTarifaEl && selTarifaEl.selectedIndex >= 0) {
          const opt = selTarifaEl.options[selTarifaEl.selectedIndex];
          selTarifaNombre = opt ? opt.textContent.replace(/^[\s📍🚗🚚]+/, '').split('($')[0].trim() : 'Local';
        }
        carritoContainer.style.display = 'block';
        carritoTbody.innerHTML = `
          <tr style="background: rgba(2, 132, 199, 0.05); border-bottom: 1.5px dashed #BAE6FD;">
            <td style="padding: 6px 6px 6px 8px; vertical-align: middle;">
              <div style="font-weight: 700; color: #0284C7; font-size: 12px; display: flex; align-items: center; gap: 4px;">
                <span>🛵</span> Delivery (${Utils.escapeHtml(selTarifaNombre)})
              </div>
              <div style="color: var(--color-text-secondary); font-size: 10.5px;">${cantDeliv ? cantDeliv.value : 1} viaje(s) a ${Utils.formatCurrency(parseFloat(inputDeliv.value) || 0)}</div>
            </td>
            <td style="text-align: center; width: 115px; font-weight: 700; color: #0369A1; font-size: 12px; vertical-align: middle;">${cantDeliv ? cantDeliv.value : 1}</td>
            <td style="text-align: right; width: 75px; font-weight: 800; color: #0284C7; font-size: 12px; vertical-align: middle;">${Utils.formatCurrency(totalUSD)}</td>
            <td style="text-align: right; width: 28px; padding-right: 6px; vertical-align: middle;">
              <button type="button" id="btn-cancel-deliv-solo" style="background:transparent; color:#ef4444; border:none; font-size:16px; font-weight:bold; cursor:pointer; padding:0; line-height:1;" title="Quitar Delivery">✕</button>
            </td>
          </tr>
        `;
        const btnCancelDeliv = carritoTbody.querySelector('#btn-cancel-deliv-solo');
        if (btnCancelDeliv) {
          btnCancelDeliv.addEventListener('click', () => {
            checkDelivery.checked = false;
            modal.querySelector('#container-monto-delivery').style.display = 'none';
            inputDeliv.value = '0.00';
            renderCarrito();
          });
        }
        totalDisplay.innerHTML = `
          <span style="font-size: 26px; font-weight: 800; line-height: 1.1; color: #065f46;">Bs ${Utils.formatNumber(totalBs, true)}</span>
          <span style="font-size: 13.5px; font-weight: 600; opacity: 0.85; color: var(--color-text-secondary); line-height: 1.1;">${Utils.formatCurrency(totalUSD)}</span>
        `;
        actualizarPagosAutom(totalUSD, totalBs);
        if (typeof actualizarBotonSaldoFavor === 'function') {
          actualizarBotonSaldoFavor();
        }
        return;
      }

      carritoContainer.style.display = 'block';
      carritoTbody.innerHTML = `
        <tr>
          <td colspan="4" style="text-align: center; padding: 26px 10px; color: var(--color-text-secondary);">
            <div style="font-size: 24px; margin-bottom: 4px; opacity: 0.5;">🛒</div>
            <div style="font-size: 12px; font-weight: 600; color: #475569;">El pedido está vacío</div>
            <div style="font-size: 11px; opacity: 0.75;">Toque los productos a la izquierda para agregarlos</div>
          </td>
        </tr>
      `;
      totalDisplay.innerHTML = `
        <span style="font-size: 26px; font-weight: 800; line-height: 1.1; color: #065f46;">Bs 0,00</span>
        <span style="font-size: 13.5px; font-weight: 600; opacity: 0.85; color: var(--color-text-secondary); line-height: 1.1;">$0.00</span>
      `;
      actualizarPagosAutom(0, 0);
      actualizarInfoPagos();
      return;
    }
    
    carritoContainer.style.display = 'block';
    
    carritoTbody.innerHTML = carrito.map((item, index) => {
      const isItemBs = item.monedaOriginal === 'VES' || item.monedaOriginal === 'Bs';
      const isBotellonFisico = !!item.esBotellonFisico;
      const isFree = item.esCortesia || item.precioUnitario === 0;
      const precioUnitarioDisplay = isFree 
        ? '<span class="text-muted" style="font-weight:600;">$0.00</span>'
        : (isItemBs 
            ? `Bs ${Utils.formatNumber(item.precioBase, true)}`
            : Utils.formatCurrency(item.precioUnitario));
      const subtotalDisplay = isFree
        ? '<span class="badge" style="background:#EDE9FE; color:#6D28D9; font-weight:700;">$0.00</span>'
        : (isItemBs
            ? `Bs ${Utils.formatNumber(item.cantidad * item.precioBase, true)} <small style="color:var(--color-text-secondary); display:block; font-size:10px;">(~${Utils.formatCurrency(item.subtotal)})</small>`
            : Utils.formatCurrency(item.subtotal));

      const cortesiaActiva = store.getConfig('cortesiaBotellonNuevo') === true;
      let badgeInfoHTML = '';
      if (isBotellonFisico && (cortesiaActiva || item.aguaCortesia)) {
        if (item.aguaCortesia) {
          badgeInfoHTML = `
            <div style="margin-top: 3px; display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap;">
              <span class="badge" style="background:#EDE9FE; color:#6D28D9; border: 1px solid #DDD6FE; font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 4px;">
                🎁 Agua Gratis (${item.litrosAguaPorUnidad || 20}L)
              </span>
              <button type="button" class="btn-toggle-cortesia" data-index="${index}" 
                style="background: #ffffff; border: 1px solid #CBD5E1; color: #475569; border-radius: 4px; font-size: 10px; font-weight: 600; padding: 0 5px; cursor: pointer;" 
                title="Haga clic para desmarcar el agua y vender solo el envase">
                ✕ Quitar
              </button>
            </div>
          `;
        } else if (cortesiaActiva) {
          badgeInfoHTML = `
            <div style="margin-top: 3px; display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap;">
              <span class="badge" style="background:#F1F5F9; color:#64748B; border: 1px solid #CBD5E1; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 4px;">
                ⚠️ Solo envase
              </span>
              <button type="button" class="btn-toggle-cortesia" data-index="${index}" 
                style="background: #EDE9FE; border: 1px solid #C4B5FD; color: #6D28D9; border-radius: 4px; font-size: 10px; font-weight: 700; padding: 0 5px; cursor: pointer;" 
                title="Haga clic para marcar e incluir agua de cortesía gratis">
                🎁 +Agua
              </button>
            </div>
          `;
        }
      } else if (item.esCortesia) {
        badgeInfoHTML = '<div style="margin-top: 2px;"><span class="badge" style="background:#EDE9FE; color:#6D28D9; font-size: 10px; padding: 1px 5px; border-radius: 4px;">🎁 Cortesía</span></div>';
      }

      return `
        <tr>
          <td style="padding: 6px 6px 6px 8px; vertical-align: middle;">
            <div style="font-weight: 600; font-size: 12px; line-height: 1.25; color: #1e293b;">
              ${Utils.escapeHtml(item.nombre)}
            </div>
            <div style="font-size: 10.5px; color: var(--color-text-secondary); margin-top: 2px;">
              ${precioUnitarioDisplay} c/u ${isItemBs && !item.esCortesia ? '<span style="color:#2563EB;">(Fijo en Bs)</span>' : ''}
            </div>
            ${badgeInfoHTML}
          </td>
          <td style="text-align:center; width: 115px; vertical-align: middle; padding: 4px 2px;">
            <div style="display:inline-flex; align-items:center; gap:3px; justify-content:center;">
              <button type="button" class="btn-qty-minus" data-index="${index}" style="width:24px; height:26px; border-radius:4px; border:1px solid #CBD5E1; background:#fff; cursor:pointer; font-weight:bold; font-size:13px; line-height:1; display:flex; align-items:center; justify-content:center; color:#334155; padding:0;" title="Restar 1">-</button>
              <input type="number" class="input-qty-direct" data-index="${index}" value="${item.cantidad}" min="1" step="1" style="width: 52px; height: 26px; text-align: center; font-weight: 700; font-size: 13px; border: 1px solid #CBD5E1; border-radius: 4px; padding: 0 4px; color: #1e293b; outline: none; -moz-appearance: textfield;" />
              <button type="button" class="btn-qty-plus" data-index="${index}" style="width:24px; height:26px; border-radius:4px; border:1px solid #CBD5E1; background:#fff; cursor:pointer; font-weight:bold; font-size:13px; line-height:1; display:flex; align-items:center; justify-content:center; color:#334155; padding:0;" title="Sumar 1">+</button>
            </div>
          </td>
          <td style="text-align:right; width: 75px; vertical-align: middle; font-weight:bold; font-size: 12px; padding: 4px 4px;">
            ${subtotalDisplay}
          </td>
          <td style="text-align:right; width: 28px; padding-right: 6px; vertical-align: middle; white-space:nowrap;">
            <button type="button" class="btn-remove-cart" data-index="${index}" style="background:transparent; color:#ef4444; border:none; font-size:16px; font-weight:bold; cursor:pointer; padding:0; line-height:1; display:inline-flex; align-items:center; justify-content:center; width:22px; height:22px; border-radius:4px;" title="Eliminar">✕</button>
          </td>
        </tr>
      `;
    }).join('');
    
    const { totalUSD, totalBs } = calcularTotalesVenta();
    totalDisplay.innerHTML = `
      <span style="font-size: 26px; font-weight: 800; line-height: 1.1; color: #065f46;">Bs ${Utils.formatNumber(totalBs, true)}</span>
      <span style="font-size: 13.5px; font-weight: 600; opacity: 0.85; color: var(--color-text-secondary); line-height: 1.1;">${Utils.formatCurrency(totalUSD)}</span>
    `;
    
    carritoTbody.querySelectorAll('.btn-remove-cart').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const idx = parseInt(btn.dataset.index);
        carrito.splice(idx, 1);
        renderCarrito();
        actualizarBadgesFichas();
      });
    });

    carritoTbody.querySelectorAll('.btn-qty-minus').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index);
        modificarCantidadCarrito(idx, -1);
      });
    });

    carritoTbody.querySelectorAll('.btn-qty-plus').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index);
        modificarCantidadCarrito(idx, 1);
      });
    });

    carritoTbody.querySelectorAll('.input-qty-direct').forEach(input => {
      input.addEventListener('change', () => {
        const idx = parseInt(input.dataset.index);
        fijarCantidadCarrito(idx, input.value);
      });
      input.addEventListener('focus', () => {
        input.select();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          input.blur();
        }
      });
    });

    carritoTbody.querySelectorAll('.btn-toggle-cortesia').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index);
        const it = carrito[idx];
        if (it && it.esBotellonFisico) {
          it.aguaCortesia = !it.aguaCortesia;
          it.litros = it.aguaCortesia ? (it.cantidad * (it.litrosAguaPorUnidad || 20)) : 0;
          renderCarrito();
        }
      });
    });
    
    actualizarPagosAutom(totalUSD, totalBs);
    if (typeof actualizarBotonSaldoFavor === 'function') {
      actualizarBotonSaldoFavor();
    }
    actualizarBadgesFichas();
  }
  
  function actualizarBalanceBadge() {
    const badge = modal.querySelector('#cliente-balance-badge');
    const cid = hiddenId ? hiddenId.value : null;
    if (!cid) {
      if (badge) badge.innerHTML = '';
      if (typeof actualizarInfoCredito === 'function') {
        actualizarInfoCredito();
      }
      if (typeof actualizarBotonSaldoFavor === 'function') {
        actualizarBotonSaldoFavor();
      }
      if (typeof refrescarSelectsMetodos === 'function') {
        refrescarSelectsMetodos();
      }
      return;
    }
    const saldoNeto = store.getSaldoNetoCliente ? store.getSaldoNetoCliente(cid) : (store.getDeudaCliente(cid) || 0);
    if (badge) {
      if (saldoNeto > 0) {
        badge.innerHTML = `<span style="color:#DC2626; background:#FEE2E2; padding:3px 8px; border-radius:6px; font-weight:700;">⚠️ Debe: ${Utils.formatCurrency(saldoNeto)}</span>`;
      } else if (saldoNeto < 0) {
        badge.innerHTML = `<span style="color:#065F46; background:#D1FAE5; padding:3px 8px; border-radius:6px; font-weight:700;">💰 Saldo a Favor: +${Utils.formatCurrency(Math.abs(saldoNeto))}</span>`;
      } else {
        badge.innerHTML = `<span style="color:#1E40AF; background:#DBEAFE; padding:3px 8px; border-radius:6px; font-weight:700;">✅ Al Día ($0.00)</span>`;
      }
    }
    if (typeof actualizarInfoCredito === 'function') {
      actualizarInfoCredito();
    }
    if (typeof actualizarBotonSaldoFavor === 'function') {
      actualizarBotonSaldoFavor();
    }
    if (typeof refrescarSelectsMetodos === 'function') {
      refrescarSelectsMetodos();
    }
  }

  const btnNewClient = modal.querySelector('#btn-quick-new-cliente');
  if (btnNewClient) {
    btnNewClient.addEventListener('click', () => {
      openClienteModal(null, (nuevoCliente) => {
        if (nuevoCliente && nuevoCliente.id) {
          searchInput.value = nuevoCliente.nombre;
          searchInput.dataset.id = nuevoCliente.id;
          hiddenId.value = nuevoCliente.id;
          actualizarInfoPagos();
          actualizarBalanceBadge();
        }
      });
    });
  }

  const btnQuickAbono = modal.querySelector('#btn-quick-abono');
  if (btnQuickAbono) {
    btnQuickAbono.addEventListener('click', () => {
      const cid = hiddenId ? hiddenId.value : null;
      openAbonoClienteDirecto(cid || null, () => {
        actualizarBalanceBadge();
      });
    });
  }

  const btnQuickPropina = modal.querySelector('#btn-quick-propina');
  if (btnQuickPropina) {
    btnQuickPropina.addEventListener('click', () => {
      openModalPropina(() => {
        showToast('Propina registrada para el cuadre de caja', 'success');
      });
    });
  }

  const searchInput = modal.querySelector('#search-cliente-input');
  const resultsDiv = modal.querySelector('#search-cliente-results');
  const hiddenId = modal.querySelector('#hidden-cliente-id');

  searchInput.addEventListener('input', () => {
    const val = searchInput.value.toLowerCase().trim();
    if (!val) {
      resultsDiv.classList.remove('active');
      hiddenId.value = '';
      searchInput.dataset.id = '';
      actualizarInfoPagos();
      actualizarBalanceBadge();
      return;
    }

    const currentClientes = store.getAll('clientes');
    const filtered = currentClientes.filter(c =>
      c.nombre.toLowerCase().includes(val) ||
      (c.rif && c.rif.toLowerCase().includes(val))
    ).slice(0, 10);

    if (filtered.length === 0) {
      resultsDiv.innerHTML = '<div class="search-item"><span class="search-item-title">No se encontraron clientes</span></div>';
    } else {
      resultsDiv.innerHTML = filtered.map(c => {
        const saldoNeto = store.getSaldoNetoCliente ? store.getSaldoNetoCliente(c.id) : (store.getDeudaCliente(c.id) || 0);
        const deuda = Math.max(0, saldoNeto);
        const saldoFavor = saldoNeto < 0 ? Math.abs(saldoNeto) : 0;
        let balanceMeta = 'Al día ($0.00)';
        if (deuda > 0) balanceMeta = `Deuda: <strong style="color:#DC2626;">${Utils.formatCurrency(deuda)}</strong>`;
        else if (saldoFavor > 0) balanceMeta = `Abono a favor: <strong style="color:#10B981;">+${Utils.formatCurrency(saldoFavor)}</strong>`;
        return `
          <div class="search-item" data-id="${c.id}" data-nombre="${Utils.escapeHtml(c.nombre)}">
            <span class="search-item-title">${Utils.escapeHtml(c.nombre)}</span>
            <span class="search-item-meta">${c.rif || 'Sin RIF'} • ${balanceMeta}</span>
          </div>
        `;
      }).join('');

      resultsDiv.querySelectorAll('.search-item').forEach(item => {
        item.addEventListener('click', () => {
          const id = item.dataset.id;
          const nombre = item.dataset.nombre;
          searchInput.value = nombre;
          searchInput.dataset.id = id;
          hiddenId.value = id;
          resultsDiv.classList.remove('active');
          actualizarInfoPagos();
          actualizarBalanceBadge();
        });
      });
    }
    resultsDiv.classList.add('active');
  });

  searchInput.addEventListener('blur', () => {
    setTimeout(() => {
      if (!hiddenId.value && searchInput.value.trim()) {
        const val = searchInput.value.toLowerCase().trim();
        const currentClientes = store.getAll('clientes');
        const match = currentClientes.find(c => 
          c.nombre.toLowerCase().trim() === val || 
          (c.rif && c.rif.toLowerCase().trim() === val)
        );
        if (match) {
          hiddenId.value = match.id;
          searchInput.dataset.id = match.id;
          searchInput.value = match.nombre;
          actualizarInfoPagos();
          actualizarBalanceBadge();
        }
      }
    }, 250);
  });

  document.addEventListener('click', (e) => {
    if (!searchInput.contains(e.target) && !resultsDiv.contains(e.target)) {
      resultsDiv.classList.remove('active');
    }
  }, { signal: posSignal });

  function extraerLitrosDeNombre(nombre) {
    const match = (nombre || '').match(/(\d+)\s*(?:l|lt|lts|litro|litros)?/i);
    return match ? parseFloat(match[1]) : 20;
  }

  function modificarCantidadCarrito(idx, delta) {
    if (!carrito[idx]) return;
    const item = carrito[idx];
    if (delta > 0 && item.categoria === 'producto' && item.tipoBotellonId) {
      const allTipos = store.getConfig('tiposBotellon') || [];
      const t = allTipos.find(p => String(p.id) === String(item.tipoBotellonId));
      if (t && t.stock !== undefined && t.stock !== null) {
        const stockDisp = parseInt(t.stock) || 0;
        if ((item.cantidad || 0) + delta > stockDisp) {
          showToast(`Stock máximo alcanzado para "${item.nombre}": ${stockDisp} unidad(es)`, 'warning');
          return;
        }
      }
    }
    const nuevo = (item.cantidad || 0) + delta;
    if (nuevo <= 0) {
      carrito.splice(idx, 1);
    } else {
      item.cantidad = nuevo;
      item.subtotal = item.cantidad * item.precioUnitario;
      if (item.esBotellonFisico) {
        item.litros = item.aguaCortesia ? (item.cantidad * (item.litrosAguaPorUnidad || 20)) : 0;
      } else {
        item.litros = item.cantidad * (item.litrosAguaPorUnidad || 20);
      }
    }
    renderCarrito();
    actualizarBadgesFichas();
  }

  function fijarCantidadCarrito(idx, cantidadExacta) {
    if (!carrito[idx]) return;
    const item = carrito[idx];
    let cant = parseInt(cantidadExacta);
    if (isNaN(cant) || cant <= 0) {
      carrito.splice(idx, 1);
    } else {
      if (item.categoria === 'producto' && item.tipoBotellonId) {
        const allTipos = store.getConfig('tiposBotellon') || [];
        const t = allTipos.find(p => String(p.id) === String(item.tipoBotellonId));
        if (t && t.stock !== undefined && t.stock !== null) {
          const stockDisp = parseInt(t.stock) || 0;
          if (stockDisp <= 0) {
            showToast(`El producto "${item.nombre}" está agotado`, 'warning');
            carrito.splice(idx, 1);
            renderCarrito();
            actualizarBadgesFichas();
            return;
          }
          if (cant > stockDisp) {
            showToast(`Cantidad supera el stock disponible (${stockDisp}). Se ajustó al máximo.`, 'warning');
            cant = stockDisp;
          }
        }
      }
      item.cantidad = cant;
      item.subtotal = cant * item.precioUnitario;
      if (item.esBotellonFisico) {
        item.litros = item.aguaCortesia ? (cant * (item.litrosAguaPorUnidad || 20)) : 0;
      } else {
        item.litros = cant * (item.litrosAguaPorUnidad || 20);
      }
    }
    renderCarrito();
    actualizarBadgesFichas();
  }

  function actualizarBadgesFichas() {
    const cards = modal.querySelectorAll('.pos-product-card');
    if (!cards.length) return;

    const qtyMap = {};
    carrito.forEach(item => {
      qtyMap[item.tipoBotellonId] = (qtyMap[item.tipoBotellonId] || 0) + item.cantidad;
    });

    cards.forEach(card => {
      const id = card.dataset.id;
      const qty = qtyMap[id] || 0;
      let badge = card.querySelector('.pos-card-qty-badge');
      if (qty > 0) {
        card.classList.add('in-cart');
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'pos-card-qty-badge';
          card.appendChild(badge);
        }
        badge.textContent = qty;
      } else {
        card.classList.remove('in-cart');
        if (badge) badge.remove();
      }
    });
  }

  function agregarItemPorFicha(tipoId, cantidad = 1) {
    const tiposBotellon = store.getConfig('tiposBotellon') || [];
    const t = tiposBotellon.find(item => String(item.id) === String(tipoId));
    if (!t) return;

    const cortesiaActiva = store.getConfig('cortesiaBotellonNuevo') === true;
    const tipoBotellonId = t.id;
    const rawNombre = t.nombre || '';
    const categoria = t.categoria === 'producto' ? 'producto' : 'relleno';

    // 🛑 Verificación de stock para productos físicos
    if (categoria === 'producto' && t.stock !== undefined && t.stock !== null) {
      const stockDisp = parseInt(t.stock) || 0;
      if (stockDisp <= 0) {
        showToast(`El producto "${rawNombre}" está agotado`, 'warning');
        return;
      }
      const existente = carrito.find(item => String(item.tipoBotellonId) === String(tipoBotellonId));
      const cantActual = existente ? (existente.cantidad || 0) : 0;
      if (cantActual + cantidad > stockDisp) {
        showToast(`Stock insuficiente para "${rawNombre}". Disponible: ${stockDisp} (en pedido: ${cantActual})`, 'warning');
        return;
      }
    }
    const esBotellonFisico = (categoria === 'producto') && Utils.esProductoConAguaCortesia(t);
    const tieneCortesia = cortesiaActiva && esBotellonFisico;
    const litrosCapacidad = esBotellonFisico 
      ? Utils.obtenerLitrosAguaProducto(t) 
      : (parseFloat(t.litros) || 20);

    const isBsProducto = (t.moneda === 'VES' || t.moneda === 'Bs');
    const monedaOriginal = isBsProducto ? 'VES' : 'USD';
    const precioBase = parseFloat(t.precio) || 0;
    const tasa = getTasaActual();

    const precioUnitario = isBsProducto ? (tasa > 0 ? (precioBase / tasa) : 0) : precioBase;

    const existenteIdx = carrito.findIndex(item => 
      String(item.tipoBotellonId) === String(tipoBotellonId) && 
      item.monedaOriginal === monedaOriginal
    );

    if (existenteIdx !== -1) {
      carrito[existenteIdx].cantidad += cantidad;
      carrito[existenteIdx].subtotal = carrito[existenteIdx].cantidad * carrito[existenteIdx].precioUnitario;
      if (carrito[existenteIdx].esBotellonFisico) {
        carrito[existenteIdx].litros = carrito[existenteIdx].aguaCortesia ? (carrito[existenteIdx].cantidad * litrosCapacidad) : 0;
      } else {
        carrito[existenteIdx].litros += (cantidad * litrosCapacidad);
      }
      // Colocar de primero también al incrementar producto existente
      const itemExistente = carrito.splice(existenteIdx, 1)[0];
      carrito.unshift(itemExistente);
    } else {
      // Los productos nuevos se colocan siempre de primero
      carrito.unshift({
        tipoBotellonId,
        categoria,
        nombre: rawNombre,
        cantidad,
        esBotellonFisico,
        aguaCortesia: tieneCortesia,
        litrosAguaPorUnidad: litrosCapacidad,
        monedaOriginal,
        precioBase,
        precioUnitario,
        subtotal: cantidad * precioUnitario,
        litros: tieneCortesia ? (litrosCapacidad * cantidad) : (esBotellonFisico ? 0 : cantidad * litrosCapacidad)
      });
    }

    renderCarrito();
    const cContainer = modal.querySelector('#carrito-container');
    if (cContainer) cContainer.scrollTop = 0;
    actualizarBadgesFichas();
  }

  let currentCategoriaFiltro = 'recarga';
  let currentSearchQuery = '';

  function renderPosFichas() {
    const grid = modal.querySelector('#pos-products-grid');
    if (!grid) return;

    const tiposBotellon = store.getConfig('tiposBotellon') || [];
    const tasa = getTasaActual();
    const cortesiaActiva = store.getConfig('cortesiaBotellonNuevo') === true;

    let filtered = tiposBotellon;
    if (currentCategoriaFiltro === 'recarga') {
      filtered = filtered.filter(t => t.categoria !== 'producto');
    } else if (currentCategoriaFiltro === 'producto') {
      filtered = filtered.filter(t => t.categoria === 'producto');
    }

    if (currentSearchQuery.trim()) {
      const q = currentSearchQuery.toLowerCase().trim();
      filtered = filtered.filter(t => (t.nombre || '').toLowerCase().includes(q));
    }

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="pos-empty-state">
          <div style="font-size: 28px; margin-bottom: 6px;">🔍</div>
          <div style="font-weight: 600; font-size: 14px;">No se encontraron productos</div>
          <div style="font-size: 12px; margin-top: 4px; color: var(--color-text-secondary);">Prueba seleccionando otra categoría o cambiando la búsqueda</div>
        </div>
      `;
      return;
    }

    const qtyMap = {};
    carrito.forEach(item => {
      qtyMap[item.tipoBotellonId] = (qtyMap[item.tipoBotellonId] || 0) + item.cantidad;
    });

    grid.innerHTML = filtered.map(t => {
      const isProducto = t.categoria === 'producto';
      const isBs = t.moneda === 'VES' || t.moneda === 'Bs';
      const precioBase = parseFloat(t.precio) || 0;
      const rawNombre = t.nombre || '';
      const esBotellonFisico = isProducto && Utils.esProductoConAguaCortesia(t);
      const tieneCortesia = cortesiaActiva && esBotellonFisico;
      const litros = esBotellonFisico ? Utils.obtenerLitrosAguaProducto(t) : (parseFloat(t.litros) || 20);
      const qtyInCart = qtyMap[t.id] || 0;
      const stock = isProducto && t.stock !== undefined && t.stock !== null ? parseInt(t.stock) : null;
      const isAgotado = isProducto && stock !== null && stock <= 0;

      let precioPrimario = '';
      let precioSecundario = '';
      if (isBs) {
        const precioUSD = tasa > 0 ? (precioBase / tasa) : 0;
        precioPrimario = `Bs ${Utils.formatNumber(precioBase, true)}`;
        precioSecundario = `$ ${Utils.formatNumber(precioUSD, true)}`;
      } else {
        const precioBs = precioBase * tasa;
        precioPrimario = `$ ${Utils.formatNumber(precioBase, true)}`;
        precioSecundario = `Bs ${Utils.formatNumber(precioBs, true)}`;
      }

      return `
        <div class="pos-product-card ${qtyInCart > 0 ? 'in-cart' : ''} ${isAgotado ? 'is-agotado' : ''}" data-id="${t.id}" title="${Utils.escapeHtml(rawNombre)}${isAgotado ? ' (Agotado)' : ''}">
          ${qtyInCart > 0 ? `<span class="pos-card-qty-badge">${qtyInCart}</span>` : ''}
          <div class="pos-card-top-row">
            <div class="pos-card-icon ${isProducto ? 'producto' : 'recarga'}">
              ${isProducto ? '📦' : '💧'}
            </div>
            ${!isProducto ? `<span class="pos-tag-litros">${litros}L</span>` : ''}
            ${esBotellonFisico ? `<span class="pos-tag-litros">${litros}L</span>` : ''}
            ${isProducto && stock !== null ? `
              <span class="pos-tag-stock ${stock === 0 ? 'empty' : (stock <= 5 ? 'low' : '')}">
                ${stock === 0 ? 'Agotado' : `Stock: ${stock}`}
              </span>
            ` : ''}
          </div>
          <div class="pos-card-title" title="${Utils.escapeHtml(rawNombre)}">${Utils.escapeHtml(rawNombre)}</div>
          <div class="pos-card-footer">
            <div>
              <div class="pos-card-price-primary">${precioPrimario}</div>
              <div class="pos-card-price-secondary">${precioSecundario}</div>
            </div>
            <div style="display: flex; align-items: center; gap: 5px;">
              ${tieneCortesia ? `<span class="pos-tag-cortesia" title="Incluye primera recarga de agua gratis">🎁</span>` : ''}
              <div class="pos-card-add-btn" title="${isAgotado ? 'Producto agotado' : 'Agregar al pedido'}">${isAgotado ? '🚫' : '+'}</div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('.pos-product-card').forEach(card => {
      card.addEventListener('click', () => {
        const id = card.dataset.id;
        if (card.classList.contains('is-agotado')) {
          const tiposBotellon = store.getConfig('tiposBotellon') || [];
          const t = tiposBotellon.find(item => String(item.id) === String(id));
          showToast(`⚠️ Aviso: "${t?.nombre || 'Producto'}" figura con stock 0 (se agrega al pedido)`, 'warning');
        }
        agregarItemPorFicha(id, 1);
      });
    });
  }

  // Configuración de pestañas de categoría y buscador
  const catPills = modal.querySelectorAll('.pos-cat-pill');
  catPills.forEach(pill => {
    pill.addEventListener('click', () => {
      catPills.forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      currentCategoriaFiltro = pill.dataset.cat || 'recarga';
      renderPosFichas();
    });
  });

  const searchFichasInput = modal.querySelector('#pos-search-input');
  if (searchFichasInput) {
    searchFichasInput.addEventListener('input', (e) => {
      currentSearchQuery = e.target.value || '';
      renderPosFichas();
    });
  }

  // Render inicial de fichas POS
  renderPosFichas();

  // Escuchar actualizaciones remotas en caliente (catálogo, stock y nivel de tanque desde Supervisor)
  window.addEventListener('stock-remoto-actualizado', () => {
    if (document.body.contains(modal)) {
      renderPosFichas();
      if (typeof actualizarBadgeTanquePV === 'function') {
        actualizarBadgeTanquePV();
      }
      if (typeof actualizarBadgesFichas === 'function') {
        actualizarBadgesFichas();
      }
    }
  }, { signal: posSignal });

  function actualizarPagosAutom(totalUSD, totalBs) {
    const pagosMontoInputs = modal.querySelectorAll('.pago-monto');
    if (pagosMontoInputs.length === 1) {
      const isUsd = isUsdMethod(modal.querySelector('.pago-metodo').value);
      pagosMontoInputs[0].value = isUsd ? (totalUSD || 0).toFixed(2) : (totalBs || 0).toFixed(2);
    }
    actualizarInfoPagos();
  }

  function getMetodosParaSelect() {
    const allActivos = store.getMetodosPago(true);
    const cid = hiddenId ? hiddenId.value : null;
    const saldoNeto = cid ? (store.getSaldoNetoCliente ? store.getSaldoNetoCliente(cid) : 0) : 0;
    const tieneSaldoFavor = saldoNeto < 0;

    return allActivos.filter(m => {
      if (m.id === 'saldo_favor') {
        return tieneSaldoFavor;
      }
      return true;
    });
  }

  function refrescarSelectsMetodos() {
    const metodosDisponibles = getMetodosParaSelect();
    modal.querySelectorAll('.pago-metodo').forEach(sel => {
      const currentVal = sel.value;
      sel.innerHTML = metodosDisponibles.map(m => `<option value="${m.id}">${formatMetodoOption(m)}</option>`).join('');
      if (metodosDisponibles.some(m => m.id === currentVal)) {
        sel.value = currentVal;
      } else {
        sel.value = 'punto';
      }
    });
  }

  function actualizarBotonSaldoFavor() {
    const container = modal.querySelector('#container-btn-saldo-favor');
    if (!container) return;

    const cid = hiddenId ? hiddenId.value : null;
    const saldoNeto = cid ? (store.getSaldoNetoCliente ? store.getSaldoNetoCliente(cid) : 0) : 0;
    const saldoFavor = saldoNeto < 0 ? Math.abs(saldoNeto) : 0;
    const { totalUSD, totalBs, tasa } = calcularTotalesVenta();

    if (saldoFavor > 0 && totalUSD > 0) {
      container.style.display = 'block';
      if (saldoFavor < totalUSD) {
        const diffUSD = totalUSD - saldoFavor;
        const diffBs = diffUSD * tasa;
        container.innerHTML = `
          <button type="button" id="btn-aplicar-saldo-favor" style="width:100%; background: linear-gradient(135deg, #ECFDF5 0%, #D1FAE5 100%); border: 1.5px solid #10B981; color: #065F46; padding: 9px 12px; border-radius: 8px; font-size: 13px; display: flex; justify-content: space-between; align-items: center; cursor: pointer; box-shadow: 0 1px 2px rgba(0,0,0,0.05); transition: all 0.2s ease;">
            <div style="display:flex; align-items:center; gap:6px; font-weight:700;">
              <span>💰</span>
              <span>Usar Saldo a Favor (${Utils.formatCurrency(saldoFavor)})</span>
            </div>
            <span style="background: #10B981; color: #fff; font-weight: 700; padding: 4px 10px; border-radius: 6px; font-size: 12px; box-shadow: 0 1px 2px rgba(0,0,0,0.1);">
              + Pagar Resto: ${Utils.formatCurrency(diffUSD)} (Bs ${Utils.formatNumber(diffBs, true)}) ➔
            </span>
          </button>
        `;
      } else {
        container.innerHTML = `
          <button type="button" id="btn-aplicar-saldo-favor" style="width:100%; background: linear-gradient(135deg, #ECFDF5 0%, #D1FAE5 100%); border: 1.5px solid #10B981; color: #065F46; padding: 9px 12px; border-radius: 8px; font-size: 13px; display: flex; justify-content: space-between; align-items: center; cursor: pointer; box-shadow: 0 1px 2px rgba(0,0,0,0.05); transition: all 0.2s ease;">
            <div style="display:flex; align-items:center; gap:6px; font-weight:700;">
              <span>💰</span>
              <span>Pagar Total con Saldo a Favor</span>
            </div>
            <span style="background: #10B981; color: #fff; font-weight: 700; padding: 4px 10px; border-radius: 6px; font-size: 12px;">
              ${Utils.formatCurrency(totalUSD)} ➔
            </span>
          </button>
        `;
      }

      const btnAplicar = container.querySelector('#btn-aplicar-saldo-favor');
      if (btnAplicar) {
        btnAplicar.addEventListener('click', () => {
          const radioContado = modal.querySelector('input[name="tipo"][value="contado"]');
          if (radioContado) {
            radioContado.checked = true;
            if (seccionPagos) seccionPagos.style.display = 'block';
            if (seccionInfoCredito) seccionInfoCredito.style.display = 'none';
          }

          const pagosList = modal.querySelector('#pagos-list');
          pagosList.innerHTML = '';

          const metodosDisponibles = getMetodosParaSelect();

          if (saldoFavor < totalUSD) {
            const diffUSD = totalUSD - saldoFavor;
            const diffBs = diffUSD * tasa;

            // Fila 1: Saldo a favor ($saldoFavor)
            const row1 = document.createElement('div');
            row1.className = 'pago-row';
            row1.style.display = 'flex';
            row1.style.alignItems = 'center';
            row1.style.gap = '6px';
            row1.style.marginBottom = '4px';
            row1.style.flexWrap = 'wrap';
            row1.innerHTML = `
              <label class="form-label" style="margin: 0; font-size: 11.5px; font-weight: 700; white-space: nowrap; flex-shrink: 0;">Métodos de Pago:</label>
              <div class="form-group" style="margin-bottom: 0; flex: 1.2; min-width: 130px;">
                <select class="form-control pago-metodo" style="height: 32px; font-size: 11.5px;">
                  ${metodosDisponibles.map(m => `<option value="${m.id}" ${m.id === 'saldo_favor' ? 'selected' : ''}>${formatMetodoOption(m)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group" style="margin-bottom: 0; flex: 1; min-width: 80px;">
                <input type="number" class="form-control pago-monto" step="0.01" min="0" value="${saldoFavor.toFixed(2)}" placeholder="0.00" style="height: 32px; font-size: 12px;"/>
              </div>
              <div style="width: 32px; flex-shrink: 0;"></div>
              <div class="form-group pago-ref-container" style="width: 100%; margin-top: 4px; display: none;">
                <div style="display: flex; gap: 8px; width: 100%;">
                  <div style="flex: 1; min-width: 0;">
                    <input type="text" class="form-control pago-referencia" placeholder="Nº de Referencia" style="height: 30px; font-size: 11px; width: 100%;"/>
                  </div>
                  <div class="pago-telefono-wrapper" style="flex: 1; min-width: 0;">
                    <input type="text" class="form-control pago-telefono" placeholder="Nº de Teléfono" style="height: 30px; font-size: 11px; width: 100%;"/>
                  </div>
                </div>
              </div>
            `;
            pagosList.appendChild(row1);

            // Fila 2: Resto a pagar (default punto en Bs)
            const row2 = document.createElement('div');
            row2.className = 'pago-row';
            row2.style.display = 'flex';
            row2.style.alignItems = 'center';
            row2.style.gap = '6px';
            row2.style.marginBottom = '4px';
            row2.style.flexWrap = 'wrap';
            row2.innerHTML = `
              <div style="width: 110px; flex-shrink: 0; font-size: 11px; font-weight: 600; color: var(--color-text-secondary); text-align: right; padding-right: 2px;">+ Resto:</div>
              <div class="form-group" style="margin-bottom: 0; flex: 1.2; min-width: 130px;">
                <select class="form-control pago-metodo" style="height: 32px; font-size: 11.5px;">
                  ${metodosDisponibles.map(m => `<option value="${m.id}" ${m.id === 'punto' ? 'selected' : ''}>${formatMetodoOption(m)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group" style="margin-bottom: 0; flex: 1; min-width: 80px;">
                <input type="number" class="form-control pago-monto" step="0.01" min="0" value="${diffBs.toFixed(2)}" placeholder="0.00" style="height: 32px; font-size: 12px;"/>
              </div>
              <button type="button" class="btn btn-danger btn-remove-pago" style="height: 32px; width: 32px; padding: 0; display: flex; align-items: center; justify-content: center; font-size: 15px; flex-shrink: 0;">✕</button>
              <div class="form-group pago-ref-container" style="width: 100%; margin-top: 4px; display: none;">
                <div style="display: flex; gap: 8px; width: 100%;">
                  <div style="flex: 1; min-width: 0;">
                    <input type="text" class="form-control pago-referencia" placeholder="Nº de Referencia" style="height: 30px; font-size: 11px; width: 100%;"/>
                  </div>
                  <div class="pago-telefono-wrapper" style="flex: 1; min-width: 0;">
                    <input type="text" class="form-control pago-telefono" placeholder="Nº de Teléfono" style="height: 30px; font-size: 11px; width: 100%;"/>
                  </div>
                </div>
              </div>
            `;
            pagosList.appendChild(row2);

            row2.querySelector('.btn-remove-pago').addEventListener('click', () => {
              row2.remove();
              actualizarInfoPagos();
            });
            row1.querySelector('.pago-monto').addEventListener('input', actualizarInfoPagos);
            row2.querySelector('.pago-monto').addEventListener('input', actualizarInfoPagos);

          } else {
            // Fila 1: Paga total con saldo a favor
            const row1 = document.createElement('div');
            row1.className = 'pago-row';
            row1.style.display = 'flex';
            row1.style.alignItems = 'center';
            row1.style.gap = '6px';
            row1.style.marginBottom = '4px';
            row1.style.flexWrap = 'wrap';
            row1.innerHTML = `
              <label class="form-label" style="margin: 0; font-size: 11.5px; font-weight: 700; white-space: nowrap; flex-shrink: 0;">Métodos de Pago:</label>
              <div class="form-group" style="margin-bottom: 0; flex: 1.2; min-width: 130px;">
                <select class="form-control pago-metodo" style="height: 32px; font-size: 11.5px;">
                  ${metodosDisponibles.map(m => `<option value="${m.id}" ${m.id === 'saldo_favor' ? 'selected' : ''}>${formatMetodoOption(m)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group" style="margin-bottom: 0; flex: 1; min-width: 80px;">
                <input type="number" class="form-control pago-monto" step="0.01" min="0" value="${totalUSD.toFixed(2)}" placeholder="0.00" style="height: 32px; font-size: 12px;"/>
              </div>
              <div style="width: 32px; flex-shrink: 0;"></div>
              <div class="form-group pago-ref-container" style="width: 100%; margin-top: 4px; display: none;">
                <div style="display: flex; gap: 8px; width: 100%;">
                  <div style="flex: 1; min-width: 0;">
                    <input type="text" class="form-control pago-referencia" placeholder="Nº de Referencia" style="height: 30px; font-size: 11px; width: 100%;"/>
                  </div>
                  <div class="pago-telefono-wrapper" style="flex: 1; min-width: 0;">
                    <input type="text" class="form-control pago-telefono" placeholder="Nº de Teléfono" style="height: 30px; font-size: 11px; width: 100%;"/>
                  </div>
                </div>
              </div>
            `;
            pagosList.appendChild(row1);
            row1.querySelector('.pago-monto').addEventListener('input', actualizarInfoPagos);
          }

          showToast('Saldo a favor aplicado a la venta', 'info');
          actualizarInfoPagos();
        });
      }
    } else {
      container.style.display = 'none';
      container.innerHTML = '';
    }
  }

  function actualizarInfoPagos() {
    const { totalUSD, totalBs, tasa } = calcularTotalesVenta();
    
    let totalPagosDolares = 0;
    let totalPagosBs = 0;
    modal.querySelectorAll('.pago-row').forEach(row => {
      const isUsd = isUsdMethod(row.querySelector('.pago-metodo').value);
      const rawVal = row.querySelector('.pago-monto').value || '0';
      const val = parseFloat(rawVal.replace(',', '.')) || 0;
      if (isUsd) {
        totalPagosDolares += val;
        totalPagosBs += val * tasa;
      } else {
        totalPagosBs += val;
        totalPagosDolares += (tasa > 0 ? val / tasa : 0);
      }
    });

    // Calculadora de Vuelto / Cambio dinámico ($ y Bs)
    const panelVuelto = modal.querySelector('#panel-vuelto-calculadora');
    const txtVueltoUSD = modal.querySelector('#txt-vuelto-usd');
    const txtVueltoBs = modal.querySelector('#txt-vuelto-bs');
    const hayExceso = (totalUSD > 0) && (totalPagosDolares > (totalUSD + 0.009) || totalPagosBs > (totalBs + 0.1));

    if (hayExceso) {
      const vueltoUSD = Math.max(0, totalPagosDolares - totalUSD);
      const vueltoBs = tasa > 0 ? vueltoUSD * tasa : Math.max(0, totalPagosBs - totalBs);
      if (panelVuelto) panelVuelto.style.display = 'flex';
      if (txtVueltoUSD) txtVueltoUSD.textContent = Utils.formatCurrency(vueltoUSD);
      if (txtVueltoBs) txtVueltoBs.textContent = `Bs ${Utils.formatNumber(vueltoBs, true)}`;
    } else {
      if (panelVuelto) panelVuelto.style.display = 'none';
    }

    const clienteId = hiddenId.value;
    if (clienteId && hayExceso) {
      diffMonto.textContent = Utils.formatCurrency(Math.max(0, totalPagosDolares - totalUSD));
      diffPanel.style.display = 'flex';
    } else {
      diffPanel.style.display = 'none';
    }
  }

  modal.querySelector('#btn-add-pago-venta').addEventListener('click', () => {
    const { totalUSD, totalBs, tasa } = calcularTotalesVenta();
    
    let otrosPagosUSD = 0;
    let otrosPagosBs = 0;
    modal.querySelectorAll('.pago-row').forEach(row => {
      const isUsd = isUsdMethod(row.querySelector('.pago-metodo').value);
      const rawVal = row.querySelector('.pago-monto').value || '0';
      const val = parseFloat(rawVal.replace(',', '.')) || 0;
      if (isUsd) {
        otrosPagosUSD += val;
        otrosPagosBs += val * tasa;
      } else {
        otrosPagosBs += val;
        otrosPagosUSD += (tasa > 0 ? val / tasa : 0);
      }
    });
    
    const remanenteBs = Math.max(0, totalBs - otrosPagosBs);
    const defaultVal = remanenteBs > 0 ? remanenteBs.toFixed(2) : "0.00";

    const metodosDisponibles = getMetodosParaSelect();

    const row = document.createElement('div');
    row.className = 'pago-row';
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.gap = '6px';
    row.style.marginBottom = '4px';
    row.style.flexWrap = 'wrap';
    row.innerHTML = `
      <div style="width: 110px; flex-shrink: 0; font-size: 11px; font-weight: 600; color: var(--color-text-secondary); text-align: right; padding-right: 2px;">+ Pago:</div>
      <div class="form-group" style="margin-bottom: 0; flex: 1.2; min-width: 130px;">
        <select class="form-control pago-metodo" style="height: 32px; font-size: 11.5px;">
          ${metodosDisponibles.map(m => `<option value="${m.id}" ${m.id === 'punto' ? 'selected' : ''}>${formatMetodoOption(m)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group" style="margin-bottom: 0; flex: 1; min-width: 80px;">
        <input type="number" class="form-control pago-monto" step="0.01" min="0" value="${defaultVal}" placeholder="0.00" style="height: 32px; font-size: 12px;"/>
      </div>
      <button type="button" class="btn btn-danger btn-remove-pago" style="height: 32px; width: 32px; padding: 0; display: flex; align-items: center; justify-content: center; font-size: 15px; flex-shrink: 0;" title="Quitar pago">✕</button>
      
      <div class="form-group pago-ref-container" style="width: 100%; margin-top: 4px; display: none;">
        <div style="display: flex; gap: 8px; width: 100%;">
          <div style="flex: 1; min-width: 0;">
            <input type="text" class="form-control pago-referencia" placeholder="Nº de Referencia" style="height: 30px; font-size: 11px; width: 100%;"/>
          </div>
          <div class="pago-telefono-wrapper" style="flex: 1; min-width: 0;">
            <input type="text" class="form-control pago-telefono" placeholder="Nº de Teléfono" style="height: 30px; font-size: 11px; width: 100%;"/>
          </div>
        </div>
      </div>
    `;
    modal.querySelector('#pagos-list').appendChild(row);
    row.querySelector('.btn-remove-pago').addEventListener('click', () => {
      row.remove();
      actualizarInfoPagos();
    });
    row.querySelector('.pago-monto').addEventListener('input', actualizarInfoPagos);
  });

  modal.querySelector('.pago-monto').addEventListener('input', actualizarInfoPagos);

  modal.querySelector('#seccion-pagos').addEventListener('change', (e) => {
    if (e.target.classList.contains('pago-metodo')) {
      const row = e.target.closest('.pago-row');
      if (!row) return;
      const input = row.querySelector('.pago-monto');
      
      const { totalUSD, totalBs, tasa } = calcularTotalesVenta();

      let otrosPagosUSD = 0;
      let otrosPagosBs = 0;
      modal.querySelectorAll('.pago-row').forEach(r => {
        if (r === row) return;
        const isUsd = isUsdMethod(r.querySelector('.pago-metodo').value);
        const rawVal = r.querySelector('.pago-monto').value || '0';
        const val = parseFloat(rawVal.replace(',', '.')) || 0;
        if (isUsd) {
          otrosPagosUSD += val;
          otrosPagosBs += val * tasa;
        } else {
          otrosPagosBs += val;
          otrosPagosUSD += (tasa > 0 ? val / tasa : 0);
        }
      });

      const remanenteUSD = Math.max(0, totalUSD - otrosPagosUSD);
      const remanenteBs = Math.max(0, totalBs - otrosPagosBs);
      
      if (isUsdMethod(e.target.value)) {
        input.value = remanenteUSD > 0 ? remanenteUSD.toFixed(2) : "0.00";
      } else {
        input.value = remanenteBs > 0 ? remanenteBs.toFixed(2) : "0.00";
      }
      
      actualizarInfoPagos();
    }
  });

  const radiosTipo = modal.querySelectorAll('input[name="tipo"]');
  const seccionPagos = modal.querySelector('#seccion-pagos');
  const seccionInfoCredito = modal.querySelector('#seccion-info-credito');

  function actualizarInfoCredito() {
    if (!seccionInfoCredito) return;
    const currentTipo = modal.querySelector('input[name="tipo"]:checked')?.value || 'contado';
    if (currentTipo !== 'credito' && !isTipoSinCobro(currentTipo)) {
      seccionInfoCredito.style.display = 'none';
      return;
    }
    seccionInfoCredito.style.display = 'block';

    if (isTipoSinCobro(currentTipo)) {
      let icon = '🤝';
      let title = 'Convenio Institucional / Especial';
      if (currentTipo === 'garantia') {
        icon = '🔄';
        title = 'Garantía / Reposición (Agua Sucia / Reclamo de Calidad)';
      } else if (currentTipo === 'cortesia') {
        icon = '🎁';
        title = 'Cortesía / Obsequio / Promoción';
      }
      seccionInfoCredito.innerHTML = `
        <div style="display: flex; align-items: center; gap: 10px; line-height: 1.4;">
          <span style="font-size: 24px;">${icon}</span>
          <div>
            <strong style="color: var(--color-primary-900);">${title} ($0.00)</strong><br/>
            <span style="font-size: 12px; color: var(--color-text-secondary);">Esta operación no genera cobro en caja ($0.00). Los litros de agua y envases se descontarán automáticamente del inventario.</span>
          </div>
        </div>
      `;
      seccionInfoCredito.style.background = 'var(--color-bg-secondary)';
      seccionInfoCredito.style.border = '1.5px solid var(--color-border)';
      return;
    }

    const cid = hiddenId ? hiddenId.value : null;
    const { totalUSD } = calcularTotalesVenta();
    if (!cid) {
      seccionInfoCredito.innerHTML = `ℹ️ Esta venta se registrará bajo modalidad de <strong>A Crédito / Saldo a Favor</strong> (debe seleccionar un cliente).`;
      seccionInfoCredito.style.background = 'var(--color-bg-secondary)';
      seccionInfoCredito.style.border = '1px solid var(--color-border)';
      return;
    }

    const cliente = store.getById('clientes', cid);
    const saldoNeto = store.getSaldoNetoCliente ? store.getSaldoNetoCliente(cid) : (store.getDeudaCliente(cid) || 0);
    const saldoFavor = saldoNeto < 0 ? Math.abs(saldoNeto) : 0;

    if (saldoFavor > 0) {
      if (saldoFavor >= totalUSD) {
        const restante = saldoFavor - totalUSD;
        seccionInfoCredito.innerHTML = `
          <div style="color: #065F46; line-height: 1.5;">
            <strong>💰 Pago con Saldo a Favor por Adelantado:</strong><br/>
            Se descontarán <strong>${Utils.formatCurrency(totalUSD)}</strong> de los <strong>${Utils.formatCurrency(saldoFavor)}</strong> que ${Utils.escapeHtml(cliente?.nombre || 'el cliente')} tiene a favor.<br/>
            Saldo a favor restante disponible: <strong style="font-size:15px; color:#047857;">+${Utils.formatCurrency(restante)}</strong>
          </div>
        `;
        seccionInfoCredito.style.background = '#ECFDF5';
        seccionInfoCredito.style.border = '1.5px solid #10B981';
      } else {
        const deudaNueva = totalUSD - saldoFavor;
        seccionInfoCredito.innerHTML = `
          <div style="color: #92400E; line-height: 1.5;">
            <strong>⚠️ Uso Parcial de Saldo a Favor:</strong><br/>
            Se consumirá todo el saldo a favor disponible (<strong>+${Utils.formatCurrency(saldoFavor)}</strong>).<br/>
            La diferencia restante de <strong>${Utils.formatCurrency(deudaNueva)}</strong> quedará registrada como <strong>deuda pendiente</strong>.
          </div>
        `;
        seccionInfoCredito.style.background = '#FFFBEB';
        seccionInfoCredito.style.border = '1.5px solid #F59E0B';
      }
    } else {
      const deudaActual = Math.max(0, saldoNeto);
      const deudaTotal = deudaActual + totalUSD;
      seccionInfoCredito.innerHTML = `
        <div style="color: var(--color-text-secondary); line-height: 1.5;">
          ℹ️ Esta venta de <strong>${Utils.formatCurrency(totalUSD)}</strong> se cargará a la cuenta de crédito de <strong>${Utils.escapeHtml(cliente?.nombre || 'el cliente')}</strong>.<br/>
          Deuda total resultante: <strong style="color:#DC2626;">${Utils.formatCurrency(deudaTotal)}</strong>
        </div>
      `;
      seccionInfoCredito.style.background = 'var(--color-bg-secondary)';
      seccionInfoCredito.style.border = '1px solid var(--color-border)';
    }
  }
  
  radiosTipo.forEach(r => {
    r.addEventListener('change', () => {
      const isSinCobro = isTipoSinCobro(r.value);
      const isCredito = (r.value === 'credito');
      if (seccionPagos) seccionPagos.style.display = (isSinCobro || isCredito) ? 'none' : 'block';
      actualizarInfoCredito();
      renderCarrito();
    });
  });
  
  const checkDelivery = modal.querySelector('#check-delivery');
  const containerDelivery = modal.querySelector('#container-monto-delivery');
  const selectTipoTarifa = modal.querySelector('#tipo-tarifa-delivery');
  const inputDelivery = modal.querySelector('#monto-delivery');
  const cantDelivery = modal.querySelector('#cant-delivery');
  
  if (checkDelivery && containerDelivery && inputDelivery) {
    const updatePrecioFromTarifa = () => {
      if (selectTipoTarifa && selectTipoTarifa.selectedIndex >= 0) {
        const opt = selectTipoTarifa.options[selectTipoTarifa.selectedIndex];
        const pVal = opt ? parseFloat(opt.dataset.precio) : 0.50;
        inputDelivery.value = (!isNaN(pVal) ? pVal : 0.50).toFixed(2);
      } else {
        inputDelivery.value = (store.getConfig('precioDelivery') ?? 0.50).toFixed(2);
      }
    };

    checkDelivery.addEventListener('change', (e) => {
      containerDelivery.style.display = e.target.checked ? 'flex' : 'none';
      if (e.target.checked) {
        updatePrecioFromTarifa();
        if (cantDelivery) cantDelivery.value = '1';
      } else {
        inputDelivery.value = '0.00';
        if (cantDelivery) cantDelivery.value = '1';
      }
      renderCarrito();
    });

    if (selectTipoTarifa) {
      selectTipoTarifa.addEventListener('change', () => {
        updatePrecioFromTarifa();
        renderCarrito();
      });
    }
    
    inputDelivery.addEventListener('input', () => {
      renderCarrito();
    });
    if (cantDelivery) {
      cantDelivery.addEventListener('input', () => renderCarrito());
    }
  }
  
  // Helper para visibilidad de referencia y teléfono
  function updateRefContainerVisibility(row) {
    if (!row) return;
    const metodoSelect = row.querySelector('.pago-metodo');
    const refContainer = row.querySelector('.pago-ref-container');
    if (!metodoSelect || !refContainer) return;
    
    const telWrapper = refContainer.querySelector('.pago-telefono-wrapper');
    const refInput = refContainer.querySelector('.pago-referencia');
    const telInput = refContainer.querySelector('.pago-telefono');
    const val = metodoSelect.value;
    
    if (val === 'pago_movil') {
      refContainer.style.display = 'block';
      if (telWrapper) telWrapper.style.display = 'block';
    } else if (val === 'transferencia') {
      refContainer.style.display = 'block';
      if (telWrapper) telWrapper.style.display = 'none';
      if (telInput) telInput.value = '';
    } else {
      refContainer.style.display = 'none';
      if (refInput) refInput.value = '';
      if (telInput) telInput.value = '';
    }
  }

  // Listener para mostrar u ocultar referencia y teléfono
  modal.addEventListener('change', (e) => {
    if (e.target.classList.contains('pago-metodo')) {
      const row = e.target.closest('.pago-row');
      updateRefContainerVisibility(row);
    }
  });

  renderCarrito();
}

function openAbonoModal() {
  const clientes = store.getAll('clientes').filter(c => {
    const deuda = store.getDeudaCliente(c.id);
    return deuda > 0;
  });

  if (clientes.length === 0) {
    showToast('No hay clientes con deuda pendiente', 'info');
    return;
  }

  const content = `
    <form id="form-abono">
      <div class="form-group">
        <label class="form-label">Cliente con Deuda *</label>
        <select class="form-control" name="clienteId" id="abono-cliente" required>
          <option value="">Seleccione un cliente</option>
          ${clientes.map(c => {
    const deuda = store.getDeudaCliente(c.id);
    return `<option value="${c.id}">${Utils.escapeHtml(c.nombre)} — Deuda: ${Utils.formatCurrency(deuda)}</option>`;
  }).join('')}
        </select>
      </div>

      <div class="alert-panel warning mb-md" id="abono-deuda-info" style="display:none">
        Deuda actual: <strong id="abono-deuda-monto">$0.00</strong>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Monto del Abono *</label>
          <input type="number" class="form-control" name="monto" step="0.01" min="0.01" required placeholder="0.00"/>
        </div>
        <div class="form-group">
          <label class="form-label">Método de Pago</label>
          <select class="form-control" name="metodo">
            ${store.getMetodosPago(true).map(m => {
              const hasCurrency = /\((usd|bs|\$)\)/i.test(m.label);
              const displayLabel = hasCurrency ? m.label : `${m.label} (${m.moneda || 'Bs'})`;
              return `<option value="${m.id}" ${m.id === 'punto' ? 'selected' : ''}>${m.icon || '💳'} ${displayLabel}</option>`;
            }).join('')}
          </select>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">Referencia (opcional)</label>
        <input type="text" class="form-control" name="referencia" placeholder="Nro. de referencia"/>
      </div>
    </form>
  `;

  const modal = openModal({
    title: 'Registrar Abono',
    content,
    saveLabel: 'Registrar Abono',
    onSave: (overlay) => {
      const form = overlay.querySelector('#form-abono');
      const fd = new FormData(form);
      const clienteId = fd.get('clienteId');
      const monto = parseFloat(fd.get('monto'));

      if (!clienteId) {
        showToast('Seleccione un cliente', 'error');
        return;
      }
      if (!monto || monto <= 0) {
        showToast('Monto inválido', 'error');
        return;
      }

      const abono = {
        id: Utils.generateId(),
        clienteId,
        monto,
        metodo: fd.get('metodo'),
        referencia: fd.get('referencia')?.trim() || '',
        fecha: Utils.nowISO()
      };

      store.save('abonos', abono);
      showToast(`Abono de ${Utils.formatCurrency(monto)} registrado correctamente`, 'success');
      closeModal();
      renderVentasTable();
    }
  });

  // Show debt info when selecting a client
  modal.querySelector('#abono-cliente').addEventListener('change', (e) => {
    const clienteId = e.target.value;
    const infoDiv = modal.querySelector('#abono-deuda-info');
    const montoSpan = modal.querySelector('#abono-deuda-monto');
    if (clienteId) {
      const deuda = store.getDeudaCliente(clienteId);
      montoSpan.textContent = Utils.formatCurrency(deuda);
      infoDiv.style.display = 'flex';
    } else {
      infoDiv.style.display = 'none';
    }
  });
}

function deleteVenta(id) {
  const proceedWithDelete = () => {
    openModal({
      title: 'Eliminar Venta',
      content: '<p>¿Estás seguro de que deseas eliminar esta venta?</p><p class="text-muted mt-md">Se restaurará el inventario correspondiente.</p>',
      saveLabel: 'Eliminar',
      onSave: () => {
        const venta = store.getById('ventas', id);
        if (venta) {
        // Restore inventory based on recorded liters and washing loss
        const inv = store.getInventarioActual();
        const litrosRestaurar = parseFloat(venta.litrosSalidaTanque) ||
          ((parseFloat(venta.litrosTotales) || (venta.botellones * 20)) + (parseFloat(venta.litrosMermaLavado) || ((parseFloat(venta.litrosTotales) || (venta.botellones * 20)) * 0.05)));
        inv.litros = Math.min(inv.capacidadTanque || Infinity, inv.litros + litrosRestaurar);
        store.setConfig('inventario', inv);

        // Restore stock of physical products
        if (venta.detalles && venta.detalles.length > 0) {
          const allTipos = store.getConfig('tiposBotellon') || [];
          let updated = false;
          venta.detalles.forEach(d => {
            if (d.categoria === 'producto' && d.tipoBotellonId) {
              const pIdx = allTipos.findIndex(p => p.id === d.tipoBotellonId);
              if (pIdx !== -1) {
                allTipos[pIdx].stock = (allTipos[pIdx].stock || 0) + (d.cantidad || 0);
                updated = true;
              }
            }
          });
          if (updated) {
            store.setConfig('tiposBotellon', allTipos);
          }
        }

        // Eliminar abonos/excedentes asociados a esta venta
        const abonosAsociados = (store.getAll('abonos') || []).filter(a => {
          if (a.ventaId === id) return true;
          // Respaldo para ventas previas: coincidencia por cliente, fecha similar (+- 2 min) y 'Excedente de venta'
          if (venta.clienteId && a.clienteId === venta.clienteId && a.referencia === 'Excedente de venta') {
            const diffMs = Math.abs(new Date(a.fecha) - new Date(venta.fecha));
            if (diffMs < 120000) return true;
          }
          return false;
        });
        abonosAsociados.forEach(a => {
          store.delete('abonos', a.id);
        });
      }
      store.delete('ventas', id);
      syncToCloud();
      showToast('Venta eliminada e inventario restaurado', 'success');
      closeModal();
      renderVentasTable();
    }
  });
  };

  if (store.isOperario()) {
    openModal({
      title: '🔒 Autorización de Administrador',
      content: `
        <div style="padding: 10px 0;">
          <p style="font-size: 13.5px; color: var(--color-danger); margin-bottom: 8px; font-weight: 600;">
            ⚠️ Anular o eliminar venta registrada
          </p>
          <p style="font-size: 13px; color: var(--color-text-secondary); margin-bottom: 12px;">
            Esta operación cancela una venta ya cobrada. Ingrese la contraseña del Administrador:
          </p>
          <input type="password" id="input-delete-admin-pwd" class="form-control" placeholder="Contraseña de Administrador" autofocus style="font-size: 15px;" onkeydown="if(event.key === 'Enter') document.getElementById('btn-modal-save')?.click()"/>
        </div>
      `,
      saveLabel: 'Autorizar Eliminación',
      onSave: (overlay) => {
        const pwd = overlay.querySelector('#input-delete-admin-pwd')?.value || '';
        if (store.checkAdminPassword(pwd)) {
          closeModal();
          proceedWithDelete();
        } else {
          showToast('Contraseña de administrador incorrecta', 'danger');
          const inp = overlay.querySelector('#input-delete-admin-pwd');
          if (inp) { inp.value = ''; inp.focus(); }
        }
      }
    });
    setTimeout(() => {
      const inp = document.getElementById('input-delete-admin-pwd');
      if (inp) inp.focus();
    }, 150);
  } else {
    proceedWithDelete();
  }
}

export function openModalCaudalimetro(fecha = Utils.todayISO(), onSaved = null) {
  const unidad = store.getConfig('unidadCaudalimetro') || 'L';
  const lectura = store.getLecturaCaudalimetro(fecha);
  
  openModal({
    title: '⏱️ Lectura de Reloj Medidor de Agua',
    content: `
      <form id="form-caudalimetro-modal" style="padding: 10px 0;">
        <p class="text-muted" style="font-size: 13px; margin-bottom: 15px;">
          Ingresa el número marcado en el reloj medidor de flujo físico de la tienda para la fecha <strong>${Utils.formatDate(fecha)}</strong>.
        </p>

        <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px; margin-bottom: 15px;">
          <div class="form-group" style="margin-bottom: 0;">
            <label class="form-label" style="font-size: 12px; font-weight: 700; color: #1E293B;">
              🌅 Lectura Inicial (Apertura)
            </label>
            <div style="position: relative;">
              <input type="number" step="any" class="form-control" name="inicial" id="caud-input-inicial" value="${lectura.inicial !== null ? lectura.inicial : ''}" placeholder="Ej: 124500" style="font-size: 16px; font-weight: 700; padding-right: 35px;" />
              <span style="position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-size: 12px; color: var(--color-text-secondary); font-weight: bold;">${unidad}</span>
            </div>
            <small style="color: var(--color-text-secondary); font-size: 11px;">Al abrir la tienda en la mañana.</small>
          </div>

          <div class="form-group" style="margin-bottom: 0;">
            <label class="form-label" style="font-size: 12px; font-weight: 700; color: #1E293B;">
              🌇 Lectura Final (Cierre)
            </label>
            <div style="position: relative;">
              <input type="number" step="any" class="form-control" name="final" id="caud-input-final" value="${lectura.final !== null ? lectura.final : ''}" placeholder="Ej: 126000" style="font-size: 16px; font-weight: 700; padding-right: 35px;" />
              <span style="position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-size: 12px; color: var(--color-text-secondary); font-weight: bold;">${unidad}</span>
            </div>
            <small style="color: var(--color-text-secondary); font-size: 11px;">Al terminar la jornada de ventas.</small>
          </div>
        </div>

        <div id="caud-preview-calculo" style="background: var(--color-bg-body, #F8FAFC); border: 1.5px dashed var(--color-border, #CBD5E1); border-radius: 8px; padding: 12px; text-align: center; margin-top: 10px;">
          <div style="font-size: 12px; color: var(--color-text-secondary);">Agua Despachada según Reloj:</div>
          <div id="caud-total-litros-preview" style="font-size: 20px; font-weight: 800; color: #10B981; margin-top: 2px;">
            ${lectura.litrosReloj.toLocaleString()} Litros
          </div>
        </div>
      </form>
    `,
    onSave: (overlay) => {
      const form = overlay.querySelector('#form-caudalimetro-modal');
      const iniVal = form.querySelector('#caud-input-inicial').value.trim();
      const finVal = form.querySelector('#caud-input-final').value.trim();

      const iniNum = iniVal !== '' ? parseFloat(iniVal) : null;
      const finNum = finVal !== '' ? parseFloat(finVal) : null;

      if (iniNum !== null && finNum !== null && finNum < iniNum) {
        showToast('⚠️ La lectura final no puede ser menor a la lectura inicial', 'warning');
        return;
      }

      const saved = store.saveLecturaCaudalimetro(fecha, {
        inicial: iniNum,
        final: finNum
      });

      closeModal();
      showToast('⏱️ Lectura de reloj medidor guardada con éxito', 'success');
      if (onSaved) onSaved(saved);
      if (typeof syncToCloud === 'function') syncToCloud();
    }
  });

  // Cálculo en vivo dentro del modal
  setTimeout(() => {
    const iniInput = document.getElementById('caud-input-inicial');
    const finInput = document.getElementById('caud-input-final');
    const previewEl = document.getElementById('caud-total-litros-preview');

    const updatePreview = () => {
      const ini = parseFloat(iniInput?.value) || 0;
      const fin = parseFloat(finInput?.value) || 0;
      const factor = unidad === 'm3' ? 1000 : 1;
      const diff = Math.max(0, (fin - ini) * factor);
      if (previewEl) {
        if (fin > 0 && ini > 0) {
          previewEl.textContent = `${diff.toLocaleString()} Litros`;
          previewEl.style.color = fin >= ini ? '#10B981' : '#DC2626';
        } else {
          previewEl.textContent = 'Ingrese lecturas para calcular';
          previewEl.style.color = 'var(--color-text-secondary)';
        }
      }
    };

    if (iniInput) iniInput.addEventListener('input', updatePreview);
    if (finInput) finInput.addEventListener('input', updatePreview);
  }, 100);
}

export function openModalPropina(onSuccess) {
  const currentTasa = store.getConfig('tasaCambio') || 40.00;
  const metodosActivos = store.getMetodosPago(true).filter(m => m.id !== 'saldo_favor');

  const content = `
    <form id="form-propina">
      <!-- Fila Monto y Moneda -->
      <div class="form-row" style="margin-bottom: 15px;">
        <div class="form-group" style="flex: 1.2;">
          <label class="form-label" style="font-weight: 700;">Monto Cobrado *</label>
          <div style="position: relative;">
            <input type="number" step="0.01" min="0.01" class="form-control" name="monto" id="propina-monto" required placeholder="0.00" style="font-size: 18px; font-weight: 700; padding-left: 12px;"/>
          </div>
        </div>
        <div class="form-group" style="flex: 0.8;">
          <label class="form-label">Moneda</label>
          <select class="form-control" name="moneda" id="propina-moneda" style="font-weight: 600;">
            <option value="Bs" selected>Bs (Bolívares)</option>
            <option value="USD">USD ($ Dólares)</option>
          </select>
        </div>
      </div>

      <!-- Conversión visual en vivo -->
      <div id="propina-conversion" style="background: #F1F5F9; border-radius: 6px; padding: 8px 12px; font-size: 13px; color: var(--color-text-secondary); margin-bottom: 15px; display: flex; justify-content: space-between; align-items: center;">
        <span>Equivalente:</span>
        <strong id="propina-conversion-txt" style="color: var(--color-primary-900); font-size: 14px;">$0.00 (Tasa: ${Utils.formatNumber(currentTasa, true)})</strong>
      </div>

      <!-- Fila Método y Referencia -->
      <div class="form-row" style="margin-bottom: 15px;">
        <div class="form-group" style="flex: 1.2;">
          <label class="form-label" style="font-weight: 700;">Método de Pago *</label>
          <select class="form-control" name="metodo" id="propina-metodo" required>
            ${metodosActivos.map(m => `<option value="${m.id}" ${m.id === 'punto' ? 'selected' : ''}>${m.icon || '💳'} ${m.label}</option>`).join('')}
          </select>
        </div>
        <div class="form-group" style="flex: 1;">
          <label class="form-label" id="lbl-propina-referencia" style="font-weight: 700;">Nº de Referencia *</label>
          <input type="text" class="form-control" name="referencia" id="propina-referencia" placeholder="Ej: 4589" style="font-weight: 600;"/>
        </div>
      </div>

      <!-- Fecha y Nota -->
      <div class="form-row" style="margin-bottom: 15px;">
        <div class="form-group" style="flex: 1;">
          <label class="form-label">Fecha</label>
          <input type="date" class="form-control" name="fecha" value="${Utils.todayISO()}" required/>
        </div>
        <div class="form-group" style="flex: 1.5;">
          <label class="form-label">Destinatario / Nota (Opcional)</label>
          <input type="text" class="form-control" name="nota" placeholder="Ej: Despachadores de turno"/>
        </div>
      </div>
    </form>
  `;

  openModal({
    title: '🎁 Registro de Propina',
    content,
    saveLabel: 'Guardar Propina',
    onSave: (overlay) => {
      const form = overlay.querySelector('#form-propina');
      const fd = new FormData(form);
      const rawMonto = parseFloat(fd.get('monto'));
      const moneda = fd.get('moneda') || 'Bs';
      const metodo = fd.get('metodo') || 'punto';
      const referencia = (fd.get('referencia') || '').trim();
      const inputFecha = fd.get('fecha') || Utils.todayISO();
      const nota = (fd.get('nota') || '').trim();

      if (isNaN(rawMonto) || rawMonto <= 0) {
        showToast('Ingrese un monto de propina válido', 'error');
        return false;
      }

      const requiereRef = ['punto', 'pago_movil', 'transferencia'].includes(metodo);
      if (requiereRef && !referencia) {
        showToast('El número de referencia es requerido para este método de pago', 'warning');
        return false;
      }

      let fechaRegistro = Utils.nowISO();
      if (inputFecha !== Utils.todayISO()) {
        fechaRegistro = new Date(inputFecha + 'T12:00:00').toISOString();
      }

      const tasa = currentTasa;
      let montoUSD = 0;
      let montoBs = 0;
      if (moneda === 'Bs' || moneda === 'VES') {
        montoBs = rawMonto;
        montoUSD = tasa > 0 ? (rawMonto / tasa) : 0;
      } else {
        montoUSD = rawMonto;
        montoBs = rawMonto * tasa;
      }

      const propina = {
        id: Utils.generateId(),
        monto: rawMonto,
        moneda,
        montoUSD,
        montoBs,
        tasa,
        metodo,
        referencia,
        nota,
        fecha: fechaRegistro
      };

      store.save('propinas', propina);
      showToast(`Propina de ${moneda === 'USD' ? Utils.formatCurrency(montoUSD) : 'Bs ' + Utils.formatNumber(montoBs, true)} registrada correctamente`, 'success');
      closeModal();

      if (typeof syncToCloud === 'function') {
        syncToCloud();
      }

      if (typeof onSuccess === 'function') {
        onSuccess(propina);
      }
    }
  });

  // Listener para la conversión en vivo y requerimiento dinámico de referencia
  setTimeout(() => {
    const inputMonto = document.getElementById('propina-monto');
    const selectMoneda = document.getElementById('propina-moneda');
    const txtConversion = document.getElementById('propina-conversion-txt');
    const selectMetodo = document.getElementById('propina-metodo');
    const inputRef = document.getElementById('propina-referencia');
    const lblRef = document.getElementById('lbl-propina-referencia');

    function updateConversion() {
      if (!inputMonto || !selectMoneda || !txtConversion) return;
      const val = parseFloat(inputMonto.value) || 0;
      const mon = selectMoneda.value;
      if (mon === 'Bs') {
        const usd = currentTasa > 0 ? (val / currentTasa) : 0;
        txtConversion.textContent = `≈ ${Utils.formatCurrency(usd)} (Tasa: ${Utils.formatNumber(currentTasa, true)})`;
      } else {
        const bs = val * currentTasa;
        txtConversion.textContent = `≈ Bs ${Utils.formatNumber(bs, true)} (Tasa: ${Utils.formatNumber(currentTasa, true)})`;
      }
    }

    function updateMetodoState() {
      if (!selectMetodo || !inputRef || !lblRef) return;
      const met = selectMetodo.value;
      const requiereRef = ['punto', 'pago_movil', 'transferencia'].includes(met);

      if (requiereRef) {
        lblRef.innerHTML = 'Nº de Referencia *';
        inputRef.required = true;
        inputRef.placeholder = 'Ej: 4589';
      } else {
        lblRef.innerHTML = 'Nº de Referencia <span style="font-weight: normal; font-size: 11.5px; color: var(--color-text-secondary);">(Opcional)</span>';
        inputRef.required = false;
        inputRef.placeholder = 'No requerido en efectivo';
      }

      // Auto-selección de moneda conveniente si se selecciona efectivo
      if (met === 'efectivo_usd' && selectMoneda) {
        selectMoneda.value = 'USD';
        updateConversion();
      } else if (met === 'efectivo_bs' && selectMoneda) {
        selectMoneda.value = 'Bs';
        updateConversion();
      }
    }

    if (inputMonto) inputMonto.addEventListener('input', updateConversion);
    if (selectMoneda) selectMoneda.addEventListener('change', updateConversion);
    if (selectMetodo) selectMetodo.addEventListener('change', updateMetodoState);

    // Ejecutar al inicio para reflejar el estado del método inicial
    updateMetodoState();
  }, 100);
}

export function openModalDetallePropinas(fecha, onUpdate) {
  const targetFecha = fecha || Utils.todayISO();
  const allPropinas = store.getAll('propinas');
  const dayStart = new Date(targetFecha + 'T00:00:00');
  const dayEnd = new Date(targetFecha + 'T23:59:59');
  const currentTasa = store.getConfig('tasaCambio') || 40.00;
  const methods = store.getMetodosPago(false);

  const propinasDia = allPropinas.filter(p => {
    const d = new Date(p.fecha);
    return d >= dayStart && d <= dayEnd;
  }).sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

  let totalBs = 0;
  let totalUSD = 0;
  propinasDia.forEach(p => {
    const tasa = p.tasa || currentTasa;
    if (p.moneda === 'Bs' || p.moneda === 'VES') {
      const mBs = parseFloat(p.monto) || 0;
      totalBs += mBs;
      totalUSD += (tasa > 0 ? mBs / tasa : 0);
    } else {
      const mUSD = parseFloat(p.monto) || 0;
      totalUSD += mUSD;
      totalBs += mUSD * tasa;
    }
  });

  const content = `
    <div style="margin-bottom: 15px;">
      <div style="display: flex; justify-content: space-between; align-items: center; background: #FFFBEB; border: 1.5px solid #FDE68A; padding: 12px 16px; border-radius: 8px; margin-bottom: 15px;">
        <div>
          <span style="font-size: 11px; font-weight: 700; color: #92400E; text-transform: uppercase;">Total Propinas (${targetFecha})</span>
          <div style="font-size: 20px; font-weight: 800; color: #B45309;">
            Bs ${Utils.formatNumber(totalBs, true)} <span style="font-size: 14px; font-weight: 600; color: #047857;">(~ ${Utils.formatCurrency(totalUSD)})</span>
          </div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" id="btn-modal-nueva-propina" style="font-size: 12px; font-weight: 700;">
          + Nueva Propina
        </button>
      </div>

      ${propinasDia.length > 0 ? `
        <div class="table-container" style="max-height: 350px; overflow-y: auto;">
          <table class="table table-sm">
            <thead>
              <tr>
                <th>Hora</th>
                <th>Método</th>
                <th>Voucher / Ref.</th>
                <th>Nota</th>
                <th style="text-align: right;">Monto</th>
                <th style="text-align: center;">Acción</th>
              </tr>
            </thead>
            <tbody>
              ${propinasDia.map(p => {
                const horaStr = new Date(p.fecha).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true });
                const foundMethod = methods.find(m => m.id === p.metodo);
                const metodoStr = foundMethod ? `${foundMethod.icon || '💳'} ${foundMethod.label}` : p.metodo;
                const isBs = p.moneda === 'Bs' || p.moneda === 'VES';
                const montoStr = isBs ? `Bs ${Utils.formatNumber(p.monto, true)}` : Utils.formatCurrency(p.monto);
                return `
                  <tr>
                    <td class="text-muted" style="font-size: 11.5px;">${horaStr}</td>
                    <td style="font-size: 12px;">${metodoStr}</td>
                    <td class="font-semibold" style="font-size: 12.5px; color: #1E40AF;">${Utils.escapeHtml(p.referencia || '-')}</td>
                    <td class="text-muted" style="font-size: 11.5px;">${Utils.escapeHtml(p.nota || '-')}</td>
                    <td style="text-align: right; font-weight: 700; color: #92400E;">${montoStr}</td>
                    <td style="text-align: center;">
                      <button type="button" class="btn btn-xs btn-danger btn-delete-prop-modal" data-id="${p.id}" style="padding: 2px 6px; font-size: 11px;" title="Eliminar registro">🗑️</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      ` : '<div class="empty-state" style="padding: 25px 0; text-align: center; color: var(--color-text-secondary);"><span style="font-size: 28px;">🎁</span><p style="margin-top: 5px; font-size: 13px;">No hay propinas registradas para esta fecha.</p></div>'}
    </div>
  `;

  openModal({
    title: `🎁 Propinas del Día (${Utils.formatDate(targetFecha)})`,
    content,
    showSave: false,
    cancelLabel: 'Cerrar',
    onSave: () => {}
  });

  setTimeout(() => {
    const btnNueva = document.getElementById('btn-modal-nueva-propina');
    if (btnNueva) {
      btnNueva.addEventListener('click', () => {
        closeModal();
        openModalPropina(() => {
          openModalDetallePropinas(targetFecha, onUpdate);
          if (typeof onUpdate === 'function') onUpdate();
        });
      });
    }

    document.querySelectorAll('.btn-delete-prop-modal').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        store.delete('propinas', id);
        showToast('Registro de propina eliminado', 'info');
        closeModal();
        openModalDetallePropinas(targetFecha, onUpdate);
        if (typeof onUpdate === 'function') onUpdate();
      });
    });
  }, 100);
}

export function openModalCajaChica(fechaInicial = null, onUpdate = null) {
  let targetFecha = fechaInicial || Utils.todayISO();

  const renderModalContent = (overlay) => {
    const data = store.getCajaChica(targetFecha);
    const iniUSD = data.inicio ? (data.inicio.montoUSD || 0) : 0;
    const iniBs = data.inicio ? (data.inicio.montoBs || 0) : 0;
    const retiros = Array.isArray(data.retiros) ? data.retiros : [];
    const totRetUSD = retiros.filter(r => r.moneda !== 'Bs').reduce((s, r) => s + (parseFloat(r.monto) || 0), 0);
    const totRetBs = retiros.filter(r => r.moneda === 'Bs').reduce((s, r) => s + (parseFloat(r.monto) || 0), 0);
    const espUSD = Math.round((iniUSD - totRetUSD) * 100) / 100;
    const espBs = Math.round((iniBs - totRetBs) * 100) / 100;

    const body = overlay.querySelector('.modal-body');
    if (!body) return;

    body.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:14px;">
        <!-- Selector de Fecha y Resumen -->
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; background:#F8FAFC; border:1px solid #E2E8F0; border-radius:8px; padding:10px 12px;">
          <div style="display:flex; align-items:center; gap:8px;">
            <label style="font-size:12.5px; font-weight:700; color:#334155; margin:0;">📅 Fecha de Caja Chica:</label>
            <input type="date" id="cc-fecha-selector" class="form-control" value="${targetFecha}" style="height:32px; font-size:13px; font-weight:600; width:145px; padding:2px 8px;" />
          </div>
          <div style="display:flex; gap:12px; flex-wrap:wrap; font-size:12px;">
            <div><span style="color:#64748B;">Saldo Esperado ($):</span> <strong style="color:${espUSD < 0 ? '#DC2626' : '#059669'};">${Utils.formatCurrency(espUSD)}</strong></div>
            <div><span style="color:#64748B;">Saldo Esperado (Bs):</span> <strong style="color:${espBs < 0 ? '#DC2626' : '#2563EB'};">Bs ${Utils.formatNumber(espBs, true)}</strong></div>
          </div>
        </div>

        <!-- 1. INICIO DE CAJA CHICA -->
        <div style="background:#FFFFFF; border:1px solid #CBD5E1; border-left:4px solid #10B981; border-radius:8px; padding:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:6px;">
            <strong style="font-size:13.5px; color:#065F46;">🟢 1. Inicio de Caja Chica (Apertura)</strong>
            ${data.inicio ? `<span class="badge badge-success" style="font-size:11px;">Registrado (${data.inicio.hora})</span>` : `<span class="badge" style="background:#FEF3C7; color:#92400E; font-size:11px;">Pendiente</span>`}
          </div>
          <div style="display:grid; grid-template-columns: 1fr 1fr 1.4fr auto; gap:8px; align-items:end;">
            <div>
              <label style="font-size:11px; font-weight:600; color:#475569;">Monto Inicial ($)</label>
              <input type="number" step="0.01" min="0" id="cc-inicio-usd" class="form-control" value="${data.inicio ? iniUSD : ''}" placeholder="0.00" style="height:34px; font-size:13px; font-weight:600;" />
            </div>
            <div>
              <label style="font-size:11px; font-weight:600; color:#475569;">Monto Inicial (Bs)</label>
              <input type="number" step="0.01" min="0" id="cc-inicio-bs" class="form-control" value="${data.inicio ? iniBs : ''}" placeholder="0.00" style="height:34px; font-size:13px; font-weight:600;" />
            </div>
            <div>
              <label style="font-size:11px; font-weight:600; color:#475569;">Nota (opcional)</label>
              <input type="text" id="cc-inicio-nota" class="form-control" value="${Utils.escapeHtml(data.inicio?.nota || '')}" placeholder="Ej: Fondo fijo diario" style="height:34px; font-size:12.5px;" />
            </div>
            <button type="button" id="btn-cc-save-inicio" class="btn btn-primary" style="height:34px; font-size:12.5px; white-space:nowrap;">💾 Guardar Inicio</button>
          </div>
        </div>

        <!-- 2. CIERRE DE CAJA CHICA -->
        <div style="background:#FFFFFF; border:1px solid #CBD5E1; border-left:4px solid #2563EB; border-radius:8px; padding:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:6px;">
            <strong style="font-size:13.5px; color:#1E40AF;">🔵 2. Cierre de Caja Chica</strong>
            ${data.cierre ? `<span class="badge badge-success" style="font-size:11px;">Cerrado (${data.cierre.hora})</span>` : `<span class="badge" style="background:#F1F5F9; color:#475569; font-size:11px;">Sin cerrar</span>`}
          </div>
          <div style="display:grid; grid-template-columns: 1fr 1fr 1.4fr auto; gap:8px; align-items:end;">
            <div>
              <label style="font-size:11px; font-weight:600; color:#475569;">Monto Cierre ($)</label>
              <input type="number" step="0.01" min="0" id="cc-cierre-usd" class="form-control" value="${data.cierre ? (data.cierre.montoUSD ?? '') : espUSD.toFixed(2)}" placeholder="0.00" style="height:34px; font-size:13px; font-weight:600;" />
            </div>
            <div>
              <label style="font-size:11px; font-weight:600; color:#475569;">Monto Cierre (Bs)</label>
              <input type="number" step="0.01" min="0" id="cc-cierre-bs" class="form-control" value="${data.cierre ? (data.cierre.montoBs ?? '') : espBs.toFixed(2)}" placeholder="0.00" style="height:34px; font-size:13px; font-weight:600;" />
            </div>
            <div>
              <label style="font-size:11px; font-weight:600; color:#475569;">Observación (opcional)</label>
              <input type="text" id="cc-cierre-nota" class="form-control" value="${Utils.escapeHtml(data.cierre?.nota || '')}" placeholder="Ej: Cuadre conforme" style="height:34px; font-size:12.5px;" />
            </div>
            <button type="button" id="btn-cc-save-cierre" class="btn btn-primary" style="height:34px; background:#2563EB; border-color:#2563EB; font-size:12.5px; white-space:nowrap;">🔒 Guardar Cierre</button>
          </div>
        </div>

        <!-- RETIROS DE CAJA CHICA (Opcional) -->
        <div style="background:#FFFFFF; border:1px solid #CBD5E1; border-left:4px solid #F59E0B; border-radius:8px; padding:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:6px;">
            <strong style="font-size:13.5px; color:#92400E;">💸 Retiros de Caja Chica (${retiros.length})</strong>
            <span style="font-size:12px; font-weight:700; color:#B45309;">Total Retirado: ${Utils.formatCurrency(totRetUSD)} · Bs ${Utils.formatNumber(totRetBs, true)}</span>
          </div>

          <div style="display:grid; grid-template-columns: 0.9fr 0.7fr 1.1fr 1.2fr; gap:8px; margin-bottom:8px;">
            <div>
              <label style="font-size:11px; font-weight:600; color:#475569;">Monto *</label>
              <input type="number" step="0.01" min="0.01" id="cc-retiro-monto" class="form-control" placeholder="0.00" style="height:34px; font-size:13px; font-weight:600;" />
            </div>
            <div>
              <label style="font-size:11px; font-weight:600; color:#475569;">Moneda</label>
              <select id="cc-retiro-moneda" class="form-control" style="height:34px; font-size:12.5px; font-weight:600;">
                <option value="USD">$ USD</option>
                <option value="Bs">Bs</option>
              </select>
            </div>
            <div>
              <label style="font-size:11px; font-weight:600; color:#475569;">Fecha del Retiro *</label>
              <input type="date" id="cc-retiro-fecha" class="form-control" value="${targetFecha}" style="height:34px; font-size:12.5px;" />
            </div>
            <div>
              <label style="font-size:11px; font-weight:600; color:#475569;">Responsable del Retiro *</label>
              <input type="text" id="cc-retiro-responsable" class="form-control" placeholder="Nombre y apellido" style="height:34px; font-size:12.5px;" />
            </div>
          </div>

          <div style="display:flex; gap:8px; align-items:end; margin-bottom:10px;">
            <div style="flex:1;">
              <label style="font-size:11px; font-weight:600; color:#475569;">Motivo / Concepto (opcional)</label>
              <input type="text" id="cc-retiro-motivo" class="form-control" placeholder="Ej: Compra de bolsas, hielo, pasaje, insumos..." style="height:34px; font-size:12.5px;" />
            </div>
            <button type="button" id="btn-cc-add-retiro" class="btn" style="height:34px; background:#F59E0B; color:#fff; font-weight:700; font-size:12.5px; white-space:nowrap;">➕ Registrar Retiro</button>
          </div>

          ${retiros.length > 0 ? `
            <div style="max-height:170px; overflow-y:auto; border:1px solid #E2E8F0; border-radius:6px;">
              <table class="table" style="font-size:12px; margin:0;">
                <thead>
                  <tr style="background:#F8FAFC;">
                    <th style="padding:6px 8px;">Fecha</th>
                    <th style="padding:6px 8px;">Responsable</th>
                    <th style="padding:6px 8px;">Motivo</th>
                    <th style="padding:6px 8px; text-align:right;">Monto</th>
                    <th style="padding:6px 8px; text-align:center; width:46px;"></th>
                  </tr>
                </thead>
                <tbody>
                  ${retiros.map(r => `
                    <tr>
                      <td style="padding:5px 8px; white-space:nowrap;">${Utils.formatDate(r.fecha)} <span style="color:#64748B; font-size:10.5px;">${r.hora || ''}</span></td>
                      <td style="padding:5px 8px; font-weight:600;">${Utils.escapeHtml(r.responsable)}</td>
                      <td style="padding:5px 8px; color:#64748B;">${Utils.escapeHtml(r.motivo || '-')}</td>
                      <td style="padding:5px 8px; text-align:right; font-weight:700; color:#B45309; white-space:nowrap;">
                        ${r.moneda === 'Bs' ? `Bs ${Utils.formatNumber(r.monto, true)}` : Utils.formatCurrency(r.monto)}
                      </td>
                      <td style="padding:5px 8px; text-align:center;">
                        <button type="button" class="btn btn-xs btn-danger btn-cc-del-retiro" data-id="${r.id}" style="padding:2px 6px; font-size:11px;" title="Eliminar retiro">🗑️</button>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : '<div style="font-size:12px; color:#64748B; text-align:center; padding:8px; background:#F8FAFC; border-radius:6px;">Sin retiros registrados en esta fecha.</div>'}
        </div>
      </div>
    `;

    // Bind events inside modal body
    body.querySelector('#cc-fecha-selector')?.addEventListener('change', (e) => {
      if (e.target.value) {
        targetFecha = e.target.value;
        renderModalContent(overlay);
      }
    });

    body.querySelector('#btn-cc-save-inicio')?.addEventListener('click', () => {
      const montoUSD = body.querySelector('#cc-inicio-usd')?.value || 0;
      const montoBs = body.querySelector('#cc-inicio-bs')?.value || 0;
      const nota = body.querySelector('#cc-inicio-nota')?.value || '';
      store.saveCajaChicaInicio(targetFecha, { montoUSD, montoBs, nota });
      syncToCloud();
      showToast('✅ Inicio de Caja Chica guardado', 'success');
      renderModalContent(overlay);
      if (typeof onUpdate === 'function') onUpdate();
    });

    body.querySelector('#btn-cc-add-retiro')?.addEventListener('click', () => {
      const monto = parseFloat(body.querySelector('#cc-retiro-monto')?.value) || 0;
      const moneda = body.querySelector('#cc-retiro-moneda')?.value || 'USD';
      const fechaRetiro = body.querySelector('#cc-retiro-fecha')?.value || targetFecha;
      const responsable = (body.querySelector('#cc-retiro-responsable')?.value || '').trim();
      const motivo = (body.querySelector('#cc-retiro-motivo')?.value || '').trim();

      if (monto <= 0) {
        showToast('Ingrese un monto válido mayor a 0 para el retiro', 'warning');
        return;
      }
      if (!responsable) {
        showToast('Ingrese el nombre del responsable del retiro', 'warning');
        body.querySelector('#cc-retiro-responsable')?.focus();
        return;
      }
      if (!fechaRetiro) {
        showToast('Seleccione la fecha del retiro', 'warning');
        return;
      }

      store.addCajaChicaRetiro(targetFecha, { monto, moneda, responsable, fechaRetiro, motivo });
      syncToCloud();
      showToast('✅ Retiro registrado en Caja Chica', 'success');
      renderModalContent(overlay);
      if (typeof onUpdate === 'function') onUpdate();
    });

    body.querySelectorAll('.btn-cc-del-retiro').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        store.deleteCajaChicaRetiro(targetFecha, id);
        syncToCloud();
        showToast('Retiro eliminado de Caja Chica', 'info');
        renderModalContent(overlay);
        if (typeof onUpdate === 'function') onUpdate();
      });
    });

    body.querySelector('#btn-cc-save-cierre')?.addEventListener('click', () => {
      const montoUSD = body.querySelector('#cc-cierre-usd')?.value || 0;
      const montoBs = body.querySelector('#cc-cierre-bs')?.value || 0;
      const nota = body.querySelector('#cc-cierre-nota')?.value || '';
      store.saveCajaChicaCierre(targetFecha, { montoUSD, montoBs, nota });
      syncToCloud();
      showToast('✅ Cierre de Caja Chica guardado', 'success');
      renderModalContent(overlay);
      if (typeof onUpdate === 'function') onUpdate();
    });
  };

  openModal({
    title: '💰 Control de Caja Chica (Inicio, Retiros y Cierre)',
    content: '<div>Cargando...</div>',
    size: 'lg',
    showSave: false,
    cancelLabel: 'Cerrar',
    onOpen: (overlay) => {
      renderModalContent(overlay);
    }
  });
}
