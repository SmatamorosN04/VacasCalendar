<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api/client.js';
import ScheduleModal from '../components/ScheduleModal.vue';
import { downloadIcsEvent, downloadCsvFile } from '../utils/exportHelpers.js';

const emit = defineEmits(['balance-updated']);
const data = ref({ user: null, requests: [], ledger: [] });
const loading = ref(true);
const modalOpen = ref(false);
const editingRequest = ref(null);

// Filtros para "Mis Ausencias y Vacaciones"
const requestTypeFilter = ref('ALL');
const requestStatusFilter = ref('ALL');
const onlyPendingWorkday = ref(false);
const requestSearch = ref('');

// Filtros para "Movimientos y Auditoría de Saldo"
const ledgerTypeFilter = ref('ALL');
const ledgerYearFilter = ref('ALL');

function formatLocalIso(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addMonthsClamped(baseDate, monthsToAdd) {
  const targetYear = baseDate.getFullYear();
  const targetMonthIndex = baseDate.getMonth() + monthsToAdd;
  const maxDay = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
  const clampedDay = Math.min(baseDate.getDate(), maxDay);
  return new Date(targetYear, targetMonthIndex, clampedDay);
}

const todayIso = formatLocalIso(new Date());
const projectionDate = ref(formatLocalIso(addMonthsClamped(new Date(), 3)));
const monthlyAccrualRate = ref(2.5);
const simulatedVacationDays = ref(0);

const movementLabels = {
  MONTHLY_ACCRUAL: 'Abono mensual automático',
  VACATION_USED: 'Ausencia agendada',
  VACATION_REFUND: 'Ajuste / Cancelación',
  MANUAL_ADJUSTMENT: 'Ajuste manual / Saldo inicial'
};

const leaveTypeMeta = {
  VACATION: {
    label: 'Vacaciones',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200/70'
  },
  DAY_OFF: {
    label: 'Home Office',
    badge: 'bg-amber-50 text-amber-700 border-amber-200/70'
  },
  COMPENSATORY: {
    label: 'Compensatorio',
    badge: 'bg-sky-50 text-sky-700 border-sky-200/70'
  }
};

function isRequestInWorkday(req) {
  if (!req) return true;
  if (typeof req.added_to_workday === 'boolean') return req.added_to_workday;
  return localStorage.getItem(`workday_added_req_${req.id}`) === 'true';
}

const scheduledDaysTotal = computed(() => {
  return data.value.requests
    .filter((r) => r.status === 'SCHEDULED' && r.leave_type === 'VACATION')
    .reduce((acc, r) => acc + Number(r.charged_days || 0), 0);
});

const activeRequestsCount = computed(() => {
  return data.value.requests.filter((r) => r.status === 'SCHEDULED').length;
});

const pendingWorkdayCount = computed(() => {
  return data.value.requests.filter(
    (r) => r.status === 'SCHEDULED' && !isRequestInWorkday(r)
  ).length;
});

const hasActiveRequestFilters = computed(() => {
  return (
    requestTypeFilter.value !== 'ALL' ||
    requestStatusFilter.value !== 'ALL' ||
    onlyPendingWorkday.value ||
    requestSearch.value.trim() !== ''
  );
});

const filteredRequests = computed(() => {
  const query = requestSearch.value.trim().toLowerCase();

  return data.value.requests.filter((r) => {
    if (requestTypeFilter.value !== 'ALL' && r.leave_type !== requestTypeFilter.value) {
      return false;
    }
    if (requestStatusFilter.value !== 'ALL' && r.status !== requestStatusFilter.value) {
      return false;
    }
    if (onlyPendingWorkday.value && (r.status !== 'SCHEDULED' || isRequestInWorkday(r))) {
      return false;
    }
    if (query) {
      const haystack = `${r.start_date || ''} ${r.end_date || ''} ${r.notes || ''}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
});

function clearRequestFilters() {
  requestTypeFilter.value = 'ALL';
  requestStatusFilter.value = 'ALL';
  onlyPendingWorkday.value = false;
  requestSearch.value = '';
}

const availableLedgerYears = computed(() => {
  const years = new Set();
  for (const item of data.value.ledger) {
    const match = String(item.created_at || '').match(/^(\d{4})/);
    if (match) years.add(match[1]);
  }
  return Array.from(years).sort((a, b) => b.localeCompare(a));
});

const hasActiveLedgerFilters = computed(() => {
  return ledgerTypeFilter.value !== 'ALL' || ledgerYearFilter.value !== 'ALL';
});

const filteredLedger = computed(() => {
  return data.value.ledger.filter((item) => {
    if (ledgerTypeFilter.value !== 'ALL') {
      if (ledgerTypeFilter.value === 'ADJUSTMENTS') {
        if (item.movement_type !== 'MANUAL_ADJUSTMENT' && item.movement_type !== 'VACATION_REFUND') {
          return false;
        }
      } else if (item.movement_type !== ledgerTypeFilter.value) {
        return false;
      }
    }

    if (ledgerYearFilter.value !== 'ALL') {
      if (!String(item.created_at || '').startsWith(ledgerYearFilter.value)) {
        return false;
      }
    }

    return true;
  });
});

function clearLedgerFilters() {
  ledgerTypeFilter.value = 'ALL';
  ledgerYearFilter.value = 'ALL';
}

const balanceProjection = computed(() => {
  const current = Number(data.value.user?.current_balance || 0);
  const rate = Math.max(0, Number(monthlyAccrualRate.value || 0));
  const simulated = Math.max(0, Number(simulatedVacationDays.value || 0));

  if (!projectionDate.value || projectionDate.value < todayIso) {
    return {
      monthsCount: 0,
      accruedDays: 0,
      simulatedDays: simulated,
      projectedBalance: Number((current - simulated).toFixed(2))
    };
  }

  const now = new Date();
  const [ty, tm] = projectionDate.value.split('-').map(Number);
  const monthsCount = Math.max(
    0,
    (ty - now.getFullYear()) * 12 + (tm - (now.getMonth() + 1))
  );

  const accruedDays = Number((monthsCount * rate).toFixed(2));
  const projectedBalance = Number((current + accruedDays - simulated).toFixed(2));

  return {
    monthsCount,
    accruedDays,
    simulatedDays: simulated,
    projectedBalance
  };
});

async function loadHistory() {
  loading.value = true;
  try {
    const [ledgerRes, settingsRes] = await Promise.all([
      api('/ledger/me'),
      api('/settings').catch(() => null)
    ]);
    data.value = ledgerRes;

    const configuredRate = Number(settingsRes?.monthly_accrual_days);
    if (configuredRate > 0) {
      monthlyAccrualRate.value = configuredRate;
    } else {
      const lastAccrual = (ledgerRes?.ledger || []).find(
        (item) => item.movement_type === 'MONTHLY_ACCRUAL' && Number(item.days_delta) > 0
      );
      if (lastAccrual) {
        monthlyAccrualRate.value = Number(lastAccrual.days_delta);
      }
    }

    if (data.value.user) {
      emit('balance-updated', data.value.user.current_balance);
    }
  } finally {
    loading.value = false;
  }
}

function openEdit(req) {
  editingRequest.value = req;
  modalOpen.value = true;
}

function handleDownloadRequestIcs(req) {
  downloadIcsEvent(req, data.value.user?.name || '');
}

function exportRequestsCsv() {
  const headers = [
    'Tipo',
    'Fecha Inicio',
    'Fecha Fin',
    'Días Descontados',
    'Estado',
    'Agregado a Workday',
    'Notas'
  ];

  const rows = filteredRequests.value.map((v) => {
    const inWorkday = isRequestInWorkday(v);
    return [
      leaveTypeMeta[v.leave_type]?.label || v.leave_type,
      v.start_date,
      v.end_date,
      v.charged_days,
      v.status === 'SCHEDULED' ? 'Agendada' : 'Cancelada',
      inWorkday ? 'Sí' : 'Pendiente',
      v.notes || ''
    ];
  });

  downloadCsvFile(`mis-ausencias-${todayIso}.csv`, headers, rows);
}

function exportLedgerCsv() {
  const headers = [
    'Fecha',
    'Movimiento',
    'Detalle',
    'Variación (días)',
    'Saldo Resultante (días)'
  ];

  const rows = filteredLedger.value.map((item) => [
    item.created_at,
    movementLabels[item.movement_type] || item.movement_type,
    item.description || '',
    item.days_delta,
    item.balance_after
  ]);

  downloadCsvFile(`movimientos-saldo-${todayIso}.csv`, headers, rows);
}

async function cancelVacation(id) {
  if (!confirm('¿Cancelar este registro y liberar los días?')) return;
  try {
    const res = await api(`/vacations/${id}/cancel`, { method: 'PATCH' });
    emit('balance-updated', res.current_balance);
    await loadHistory();
  } catch (err) {
    alert(err.message);
  }
}

onMounted(loadHistory);
</script>

<template>
  <div class="space-y-6">
    <!-- Tarjetas de Resumen (1 col móvil -> 3 cols escritorio) -->
    <div v-if="data.user" class="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
      <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 flex items-center gap-4">
        <div class="w-11 h-11 rounded-2xl bg-orange-50 border border-orange-100 flex items-center justify-center text-orange-600 shrink-0">
          <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <div>
          <p class="text-xs font-medium text-slate-500">Saldo actual disponible</p>
          <p class="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
            {{ data.user.current_balance }} <span class="text-xs font-semibold text-slate-400">días</span>
          </p>
        </div>
      </div>

      <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 flex items-center gap-4">
        <div class="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
          <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        </div>
        <div>
          <p class="text-xs font-medium text-slate-500">Vacaciones agendadas</p>
          <p class="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
            {{ scheduledDaysTotal }} <span class="text-xs font-semibold text-slate-400">días</span>
          </p>
        </div>
      </div>

      <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 flex items-center gap-4">
        <div class="w-11 h-11 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 shrink-0">
          <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
          </svg>
        </div>
        <div>
          <p class="text-xs font-medium text-slate-500">Solicitudes activas</p>
          <p class="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
            {{ activeRequestsCount }} <span class="text-xs font-semibold text-slate-400">registros</span>
          </p>
        </div>
      </div>
    </div>

    <!-- Calculadora / Proyección de Saldo Futuro (ajustada al espacio justo) -->
    <div
      v-if="data.user"
      class="w-full md:w-fit max-w-full bg-white rounded-2xl border border-slate-200/80 shadow-xs px-4 py-3.5 sm:px-5 sm:py-4"
    >
      <div class="flex flex-wrap items-end gap-3 sm:gap-4">
        <div class="w-full sm:w-auto sm:pr-2 sm:border-r sm:border-slate-100 self-center">
          <h2 class="font-bold text-slate-900 text-xs sm:text-sm tracking-tight">
            Proyección de Saldo
          </h2>
          <p class="text-[11px] text-slate-400 tabular-nums mt-0.5">
            {{ data.user.current_balance }}d + {{ balanceProjection.accruedDays }}d ({{ balanceProjection.monthsCount }}m)
            <template v-if="balanceProjection.simulatedDays > 0">
              − {{ balanceProjection.simulatedDays }}d
            </template>
          </p>
        </div>

        <div>
          <label class="block text-[11px] font-semibold text-slate-500 mb-1">Fecha objetivo</label>
          <input
            v-model="projectionDate"
            type="date"
            :min="todayIso"
            class="w-36 px-2.5 py-1.5 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs font-medium text-slate-900 tabular-nums outline-none transition-all"
          />
        </div>

        <div>
          <label class="block text-[11px] font-semibold text-slate-500 mb-1">Días / mes</label>
          <input
            v-model.number="monthlyAccrualRate"
            type="number"
            step="0.25"
            min="0"
            max="10"
            class="w-20 px-2.5 py-1.5 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs font-medium text-slate-900 tabular-nums outline-none transition-all"
          />
        </div>

        <div>
          <label class="block text-[11px] font-semibold text-slate-500 mb-1">Simular uso</label>
          <input
            v-model.number="simulatedVacationDays"
            type="number"
            step="0.5"
            min="0"
            placeholder="0"
            class="w-20 px-2.5 py-1.5 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs font-medium text-slate-900 tabular-nums outline-none transition-all"
          />
        </div>

        <div class="pl-1 sm:pl-2 flex items-center gap-2 self-center pt-1 sm:pt-3">
          <span class="text-xs font-medium text-slate-500">Estimado:</span>
          <span
            :class="[
              'px-3 py-1.5 rounded-xl text-sm font-bold tabular-nums border',
              balanceProjection.projectedBalance < 0
                ? 'bg-red-50 text-red-600 border-red-200/80'
                : 'bg-orange-50/90 text-orange-600 border-orange-200/80'
            ]"
          >
            {{ balanceProjection.projectedBalance }}d
          </span>
        </div>
      </div>
    </div>

    <!-- BLOQUE 1: Mis Ausencias y Vacaciones -->
    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
      <div class="px-4 sm:px-6 py-4 border-b border-slate-100 space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <div class="flex items-center gap-2">
              <h2 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
                Mis Ausencias y Vacaciones
              </h2>
              <span
                v-if="!loading"
                class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 tabular-nums"
              >
                {{ filteredRequests.length }}{{ hasActiveRequestFilters ? ` / ${data.requests.length}` : '' }}
              </span>
            </div>
            <p class="text-xs text-slate-400 mt-0.5">Historial de solicitudes agendadas y canceladas</p>
          </div>

          <button
            v-if="filteredRequests.length > 0"
            type="button"
            @click="exportRequestsCsv"
            class="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100/90 hover:bg-slate-200/70 border border-slate-200/70 transition-colors cursor-pointer"
          >
            <svg class="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            Exportar CSV
          </button>
        </div>

        <!-- Barra de filtros de ausencias -->
        <div v-if="data.requests.length > 0" class="flex flex-wrap items-center gap-2 pt-0.5">
          <div class="inline-flex items-center bg-slate-100/90 p-0.5 rounded-xl border border-slate-200/60">
            <button
              v-for="opt in [
                { id: 'ALL', label: 'Todos' },
                { id: 'VACATION', label: 'Vacaciones' },
                { id: 'DAY_OFF', label: 'Home Office' },
                { id: 'COMPENSATORY', label: 'Compensatorio' }
              ]"
              :key="opt.id"
              type="button"
              @click="requestTypeFilter = opt.id"
              :class="[
                'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer',
                requestTypeFilter === opt.id
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              ]"
            >
              {{ opt.label }}
            </button>
          </div>

          <select
            v-model="requestStatusFilter"
            class="px-2.5 py-1.5 bg-slate-50/90 border border-slate-200/80 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-orange-500 cursor-pointer"
          >
            <option value="ALL">Estado: Todos</option>
            <option value="SCHEDULED">Agendadas</option>
            <option value="CANCELLED">Canceladas</option>
          </select>

          <button
            type="button"
            @click="onlyPendingWorkday = !onlyPendingWorkday"
            :class="[
              'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer',
              onlyPendingWorkday
                ? 'bg-amber-50 text-amber-800 border-amber-300'
                : 'bg-slate-50/90 text-slate-600 border-slate-200/80 hover:bg-slate-100'
            ]"
          >
            <span
              :class="[
                'w-1.5 h-1.5 rounded-full',
                onlyPendingWorkday ? 'bg-amber-500' : 'bg-slate-400'
              ]"
            ></span>
            <span>Pendientes Workday</span>
            <span v-if="pendingWorkdayCount > 0" class="tabular-nums font-bold">
              ({{ pendingWorkdayCount }})
            </span>
          </button>

          <div class="relative flex-1 min-w-44 sm:max-w-60">
            <input
              v-model="requestSearch"
              type="text"
              placeholder="Buscar fecha o nota..."
              class="w-full pl-3 pr-7 py-1.5 bg-slate-50/90 focus:bg-white border border-slate-200/80 focus:border-orange-500 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 outline-none transition-all"
            />
            <button
              v-if="requestSearch"
              type="button"
              @click="requestSearch = ''"
              class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs cursor-pointer"
            >
              ×
            </button>
          </div>

          <button
            v-if="hasActiveRequestFilters"
            type="button"
            @click="clearRequestFilters"
            class="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-orange-600 hover:bg-orange-50 transition-colors cursor-pointer"
          >
            Limpiar
          </button>
        </div>
      </div>

      <!-- Vista Móvil (< md): Tarjetas -->
      <div class="md:hidden divide-y divide-slate-100">
        <div v-if="loading" class="p-6 text-center text-xs text-slate-400">Cargando historial...</div>
        <div v-else-if="filteredRequests.length === 0" class="p-8 text-center text-xs text-slate-400">
          {{
            hasActiveRequestFilters
              ? 'No hay ausencias que coincidan con los filtros seleccionados.'
              : 'Aún no tienes ausencias ni vacaciones registradas.'
          }}
        </div>
        <div
          v-for="v in filteredRequests"
          :key="v.id"
          :class="['p-4 space-y-3', v.status === 'CANCELLED' ? 'bg-slate-50/60 opacity-75' : '']"
        >
          <div class="flex items-center justify-between gap-2">
            <span
              :class="[
                'inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold border',
                v.status === 'CANCELLED'
                  ? 'bg-slate-100 text-slate-500 border-slate-200/70'
                  : (leaveTypeMeta[v.leave_type]?.badge || 'bg-slate-100 text-slate-700 border-slate-200')
              ]"
            >
              {{ leaveTypeMeta[v.leave_type]?.label || v.leave_type }}
            </span>

            <span
              :class="[
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold',
                v.status === 'SCHEDULED'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                  : 'bg-red-50 text-red-600 border border-red-200/70'
              ]"
            >
              <span class="w-1.5 h-1.5 rounded-full" :class="v.status === 'SCHEDULED' ? 'bg-emerald-500' : 'bg-red-500'"></span>
              {{ v.status === 'SCHEDULED' ? 'Agendada' : 'Cancelada' }}
            </span>
          </div>

          <div class="flex items-center justify-between text-xs">
            <span class="font-bold text-slate-800 tabular-nums">
              {{ v.start_date === v.end_date ? v.start_date : `${v.start_date} → ${v.end_date}` }}
            </span>
            <span class="font-bold text-slate-700 tabular-nums bg-slate-100 px-2 py-0.5 rounded-md">
              {{ v.charged_days }}d
            </span>
          </div>

          <p v-if="v.notes" class="text-xs text-slate-500 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
            {{ v.notes }}
          </p>

          <div v-if="v.status === 'SCHEDULED'" class="grid grid-cols-3 gap-2 pt-1">
            <button
              @click="handleDownloadRequestIcs(v)"
              class="py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200/80 transition-colors cursor-pointer"
            >
              .ics
            </button>
            <button
              @click="openEdit(v)"
              class="py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-orange-50 hover:text-orange-700 transition-colors cursor-pointer"
            >
              Editar
            </button>
            <button
              @click="cancelVacation(v.id)"
              class="py-2 rounded-xl text-xs font-semibold text-red-600 bg-red-50/80 hover:bg-red-100 transition-colors cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </div>
      </div>

      <!-- Vista Escritorio (md+): Tabla -->
      <div class="hidden md:block overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="text-[11px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50/70 border-b border-slate-200/70">
            <tr>
              <th class="px-6 py-3.5">Tipo</th>
              <th class="px-4 py-3.5">Inicio</th>
              <th class="px-4 py-3.5">Fin</th>
              <th class="px-4 py-3.5">Descuento</th>
              <th class="px-4 py-3.5">Notas</th>
              <th class="px-4 py-3.5">Estado</th>
              <th class="px-6 py-3.5 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-if="loading">
              <td colspan="7" class="px-6 py-8 text-center text-xs text-slate-400">Cargando historial...</td>
            </tr>
            <tr v-else-if="filteredRequests.length === 0">
              <td colspan="7" class="px-6 py-10 text-center text-xs text-slate-400">
                {{
                  hasActiveRequestFilters
                    ? 'No hay ausencias que coincidan con los filtros seleccionados.'
                    : 'Aún no tienes ausencias ni vacaciones registradas.'
                }}
              </td>
            </tr>
            <tr
              v-for="v in filteredRequests"
              :key="v.id"
              :class="['transition-colors', v.status === 'CANCELLED' ? 'bg-slate-50/50 text-slate-400' : 'hover:bg-slate-50/70']"
            >
              <td class="px-6 py-3.5">
                <span
                  :class="[
                    'inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold border',
                    v.status === 'CANCELLED'
                      ? 'bg-slate-100 text-slate-500 border-slate-200/70'
                      : (leaveTypeMeta[v.leave_type]?.badge || 'bg-slate-100 text-slate-700 border-slate-200')
                  ]"
                >
                  {{ leaveTypeMeta[v.leave_type]?.label || v.leave_type }}
                </span>
              </td>
              <td class="px-4 py-3.5 font-semibold text-xs tabular-nums" :class="v.status === 'CANCELLED' ? 'text-slate-400' : 'text-slate-800'">
                {{ v.start_date }}
              </td>
              <td class="px-4 py-3.5 font-semibold text-xs tabular-nums" :class="v.status === 'CANCELLED' ? 'text-slate-400' : 'text-slate-800'">
                {{ v.end_date }}
              </td>
              <td class="px-4 py-3.5 text-xs font-bold tabular-nums" :class="v.status === 'CANCELLED' ? 'text-slate-400' : 'text-slate-700'">
                {{ v.charged_days }}d
              </td>
              <td class="px-4 py-3.5 text-slate-500 text-xs max-w-xs truncate" :title="v.notes || ''">
                {{ v.notes || '—' }}
              </td>
              <td class="px-4 py-3.5">
                <span
                  :class="[
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold',
                    v.status === 'SCHEDULED'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                      : 'bg-red-50 text-red-600 border border-red-200/70'
                  ]"
                >
                  <span class="w-1.5 h-1.5 rounded-full" :class="v.status === 'SCHEDULED' ? 'bg-emerald-500' : 'bg-red-500'"></span>
                  {{ v.status === 'SCHEDULED' ? 'Agendada' : 'Cancelada' }}
                </span>
              </td>
              <td class="px-6 py-3.5 text-right">
                <div v-if="v.status === 'SCHEDULED'" class="inline-flex items-center gap-1.5">
                  <button
                    @click="handleDownloadRequestIcs(v)"
                    title="Descargar evento para Outlook / Google Calendar"
                    class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100/80 hover:bg-slate-200/70 transition-colors cursor-pointer"
                  >
                    .ics
                  </button>
                  <button
                    @click="openEdit(v)"
                    class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 hover:text-orange-700 bg-slate-100/80 hover:bg-orange-50 transition-colors cursor-pointer"
                  >
                    Editar
                  </button>
                  <button
                    @click="cancelVacation(v.id)"
                    class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
                <span v-else class="text-xs text-slate-400 italic">Sin acciones</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- BLOQUE 2: Movimientos y Auditoría de Saldo -->
    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
      <div class="px-4 sm:px-6 py-4 border-b border-slate-100 space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <div class="flex items-center gap-2">
              <h2 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
                Movimientos y Auditoría de Saldo
              </h2>
              <span
                v-if="!loading"
                class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 tabular-nums"
              >
                {{ filteredLedger.length }}{{ hasActiveLedgerFilters ? ` / ${data.ledger.length}` : '' }}
              </span>
            </div>
            <p class="text-xs text-slate-400 mt-0.5">Abonos mensuales automáticos, descuentos y ajustes manuales</p>
          </div>

          <button
            v-if="filteredLedger.length > 0"
            type="button"
            @click="exportLedgerCsv"
            class="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100/90 hover:bg-slate-200/70 border border-slate-200/70 transition-colors cursor-pointer"
          >
            <svg class="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            Exportar CSV
          </button>
        </div>

        <!-- Barra de filtros de movimientos -->
        <div v-if="data.ledger.length > 0" class="flex flex-wrap items-center gap-2 pt-0.5">
          <div class="inline-flex items-center bg-slate-100/90 p-0.5 rounded-xl border border-slate-200/60">
            <button
              v-for="opt in [
                { id: 'ALL', label: 'Todos' },
                { id: 'MONTHLY_ACCRUAL', label: 'Abonos mensuales' },
                { id: 'VACATION_USED', label: 'Descuentos' },
                { id: 'ADJUSTMENTS', label: 'Ajustes / Cancelaciones' }
              ]"
              :key="opt.id"
              type="button"
              @click="ledgerTypeFilter = opt.id"
              :class="[
                'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer',
                ledgerTypeFilter === opt.id
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              ]"
            >
              {{ opt.label }}
            </button>
          </div>

          <select
            v-if="availableLedgerYears.length > 1"
            v-model="ledgerYearFilter"
            class="px-2.5 py-1.5 bg-slate-50/90 border border-slate-200/80 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-orange-500 cursor-pointer tabular-nums"
          >
            <option value="ALL">Año: Todos</option>
            <option v-for="y in availableLedgerYears" :key="y" :value="y">
              {{ y }}
            </option>
          </select>

          <button
            v-if="hasActiveLedgerFilters"
            type="button"
            @click="clearLedgerFilters"
            class="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-orange-600 hover:bg-orange-50 transition-colors cursor-pointer"
          >
            Limpiar
          </button>
        </div>
      </div>

      <!-- Vista Móvil (< md): Tarjetas de movimientos -->
      <div class="md:hidden divide-y divide-slate-100">
        <div v-if="!loading && filteredLedger.length === 0" class="p-8 text-center text-xs text-slate-400">
          {{
            hasActiveLedgerFilters
              ? 'No hay movimientos que coincidan con el filtro seleccionado.'
              : 'Sin movimientos registrados.'
          }}
        </div>
        <div v-for="item in filteredLedger" :key="item.id" class="p-4 flex items-start justify-between gap-3">
          <div class="space-y-1 min-w-0">
            <p class="text-xs font-bold text-slate-800">
              {{ movementLabels[item.movement_type] || item.movement_type }}
            </p>
            <p class="text-xs text-slate-500 leading-snug">{{ item.description }}</p>
            <p class="text-[11px] text-slate-400 tabular-nums">{{ item.created_at }}</p>
          </div>
          <div class="text-right shrink-0 space-y-1">
            <span
              :class="[
                'inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold tabular-nums',
                item.days_delta > 0
                  ? 'bg-emerald-50 text-emerald-700'
                  : item.days_delta < 0
                    ? 'bg-red-50 text-red-600'
                    : 'bg-slate-100 text-slate-500'
              ]"
            >
              {{ item.days_delta > 0 ? `+${item.days_delta}` : item.days_delta }}d
            </span>
            <p class="text-xs font-bold text-slate-900 tabular-nums">Saldo: {{ item.balance_after }}d</p>
          </div>
        </div>
      </div>

      <!-- Vista Escritorio (md+): Tabla -->
      <div class="hidden md:block overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="text-[11px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50/70 border-b border-slate-200/70">
            <tr>
              <th class="px-6 py-3.5">Fecha</th>
              <th class="px-4 py-3.5">Movimiento</th>
              <th class="px-4 py-3.5">Detalle</th>
              <th class="px-4 py-3.5 text-right">Variación</th>
              <th class="px-6 py-3.5 text-right">Saldo Resultante</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-if="!loading && filteredLedger.length === 0">
              <td colspan="5" class="px-6 py-10 text-center text-xs text-slate-400">
                {{
                  hasActiveLedgerFilters
                    ? 'No hay movimientos que coincidan con el filtro seleccionado.'
                    : 'Sin movimientos registrados.'
                }}
              </td>
            </tr>
            <tr v-for="item in filteredLedger" :key="item.id" class="hover:bg-slate-50/70 transition-colors">
              <td class="px-6 py-3.5 text-xs text-slate-500 tabular-nums whitespace-nowrap">{{ item.created_at }}</td>
              <td class="px-4 py-3.5 font-semibold text-xs text-slate-800">{{ movementLabels[item.movement_type] || item.movement_type }}</td>
              <td class="px-4 py-3.5 text-xs text-slate-500">{{ item.description }}</td>
              <td class="px-4 py-3.5 text-right tabular-nums">
                <span
                  :class="[
                    'inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold',
                    item.days_delta > 0
                      ? 'bg-emerald-50 text-emerald-700'
                      : item.days_delta < 0
                        ? 'bg-red-50 text-red-600'
                        : 'bg-slate-100 text-slate-500'
                  ]"
                >
                  {{ item.days_delta > 0 ? `+${item.days_delta}` : item.days_delta }}d
                </span>
              </td>
              <td class="px-6 py-3.5 text-right font-bold text-sm text-slate-900 tabular-nums">{{ item.balance_after }}d</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <ScheduleModal
      v-if="data.user"
      :open="modalOpen"
      :edit-request="editingRequest"
      :current-user="data.user"
      @close="modalOpen = false"
      @saved="loadHistory"
    />
  </div>
</template>