<script setup>
import { ref, computed } from 'vue';
import { downloadCsvFile } from '../utils/exportHelpers.js';

const props = defineProps({
  users: { type: Array, default: () => [] },
  requests: { type: Array, default: () => [] }
});

const currentYear = new Date().getFullYear();
const selectedYear = ref(currentYear);
const leaveFilter = ref('VACATION'); // 'VACATION' | 'ALL'
const onlyActiveUsers = ref(true);

const monthLabels = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'
];

const availableYears = computed(() => {
  const years = new Set([currentYear - 1, currentYear, currentYear + 1]);
  for (const r of props.requests || []) {
    const y = Number(String(r.start_date || '').slice(0, 4));
    if (y > 2000) years.add(y);
  }
  return Array.from(years).sort((a, b) => b - a);
});

function parseIsoLocal(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/**
 * Distribuye los días de cada solicitud entre los meses reales del año seleccionado.
 * - Si leaveFilter === 'VACATION': prorratea charged_days proporcionalmente entre los meses del rango.
 * - Si leaveFilter === 'ALL': cuenta los días naturales (excluyendo domingos) dentro de cada mes.
 */
const matrixRows = computed(() => {
  const targetYear = Number(selectedYear.value);
  const filteredUsers = (props.users || [])
    .filter((u) => !onlyActiveUsers.value || u.is_active !== 0)
    .slice()
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  const validRequests = (props.requests || []).filter((r) => {
    if (!r || r.status === 'CANCELLED' || !r.start_date || !r.end_date) return false;
    if (leaveFilter.value === 'VACATION' && r.leave_type !== 'VACATION') return false;
    const startY = Number(r.start_date.slice(0, 4));
    const endY = Number(r.end_date.slice(0, 4));
    return startY <= targetYear && endY >= targetYear;
  });

  const userBuckets = new Map();
  for (const u of filteredUsers) {
    userBuckets.set(u.id, Array(12).fill(0));
  }

  for (const req of validRequests) {
    const bucket = userBuckets.get(req.user_id);
    if (!bucket) continue;

    const start = parseIsoLocal(req.start_date);
    const end = parseIsoLocal(req.end_date);
    if (end < start) continue;

    // Contar días efectivos totales del rango y por mes dentro de targetYear
    const monthDayCounts = Array(12).fill(0);
    let totalRangeUnits = 0;

    const cursor = new Date(start);
    while (cursor <= end) {
      const isSunday = cursor.getDay() === 0;
      if (!isSunday) {
        totalRangeUnits += 1;
        if (cursor.getFullYear() === targetYear) {
          monthDayCounts[cursor.getMonth()] += 1;
        }
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    if (totalRangeUnits === 0) continue;

    if (leaveFilter.value === 'VACATION') {
      const charged = Number(req.charged_days || 0);
      for (let m = 0; m < 12; m++) {
        if (monthDayCounts[m] > 0) {
          bucket[m] += (charged * monthDayCounts[m]) / totalRangeUnits;
        }
      }
    } else {
      for (let m = 0; m < 12; m++) {
        bucket[m] += monthDayCounts[m];
      }
    }
  }

  return filteredUsers.map((u) => {
    const rawMonths = userBuckets.get(u.id) || Array(12).fill(0);
    const months = rawMonths.map((val) => Number(val.toFixed(1)));
    const yearTotal = Number(months.reduce((acc, v) => acc + v, 0).toFixed(1));

    return {
      user: u,
      months,
      yearTotal
    };
  });
});

const monthlyTotals = computed(() => {
  const totals = Array(12).fill(0);
  for (const row of matrixRows.value) {
    for (let m = 0; m < 12; m++) {
      totals[m] += row.months[m];
    }
  }
  return totals.map((v) => Number(v.toFixed(1)));
});

const grandTotal = computed(() =>
  Number(monthlyTotals.value.reduce((acc, v) => acc + v, 0).toFixed(1))
);

function getHeatCellClass(value) {
  if (!value || value <= 0) {
    return 'bg-slate-50/70 text-slate-300 border-slate-100';
  }
  if (value <= 1.5) {
    return 'bg-orange-100/80 text-orange-800 border-orange-200/70 font-semibold';
  }
  if (value <= 3.5) {
    return 'bg-orange-300/85 text-orange-950 border-orange-400/60 font-bold';
  }
  if (value <= 6) {
    return 'bg-orange-500 text-white border-orange-600/50 font-bold';
  }
  return 'bg-orange-700 text-white border-orange-800/50 font-bold';
}

function formatCell(val) {
  if (!val || val <= 0) return '·';
  return Number.isInteger(val) ? String(val) : val.toFixed(1);
}

function handleExportCsv() {
  const modeLabel = leaveFilter.value === 'VACATION' ? 'vacaciones' : 'todas-ausencias';
  const headers = [
    'Colaborador',
    'Rol',
    ...monthLabels,
    `Total ${selectedYear.value} (días)`,
    'Saldo Actual (días)'
  ];

  const rows = matrixRows.value.map((row) => [
    row.user.name,
    row.user.is_generalist ? 'Generalista TI' : row.user.role === 'ADMIN' ? 'Admin' : 'Colaborador',
    ...row.months,
    row.yearTotal,
    row.user.current_balance ?? ''
  ]);

  downloadCsvFile(
    `mapa-calor-${modeLabel}-${selectedYear.value}.csv`,
    headers,
    rows
  );
}
</script>

<template>
  <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
    <!-- Encabezado y controles -->
    <div class="px-4 sm:px-6 py-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div>
        <h2 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
          Mapa de Calor Anual por Colaborador
        </h2>
        <p class="text-xs text-slate-400 mt-0.5">
          Distribución mensual de días tomados o agendados en {{ selectedYear }}
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <!-- Filtro tipo -->
        <div class="inline-flex items-center bg-slate-100/90 p-0.5 rounded-xl border border-slate-200/60">
          <button
            type="button"
            @click="leaveFilter = 'VACATION'"
            :class="[
              'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer',
              leaveFilter === 'VACATION'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            ]"
          >
            Solo Vacaciones
          </button>
          <button
            type="button"
            @click="leaveFilter = 'ALL'"
            :class="[
              'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer',
              leaveFilter === 'ALL'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            ]"
          >
            Todas las ausencias
          </button>
        </div>

        <!-- Selector de año -->
        <select
          v-model.number="selectedYear"
          class="px-2.5 py-1.5 bg-slate-50/90 border border-slate-200/80 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-orange-500 cursor-pointer tabular-nums"
        >
          <option v-for="y in availableYears" :key="y" :value="y">
            {{ y }}
          </option>
        </select>

        <!-- Exportar CSV -->
        <button
          v-if="matrixRows.length > 0"
          type="button"
          @click="handleExportCsv"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100/90 hover:bg-slate-200/70 border border-slate-200/70 transition-colors cursor-pointer"
        >
          <svg class="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
          </svg>
          CSV
        </button>
      </div>
    </div>

    <!-- Matriz scrollable -->
    <div class="overflow-x-auto">
      <table class="w-full text-xs text-left border-collapse">
        <thead>
          <tr class="text-[11px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50/70 border-b border-slate-200/70">
            <th class="sticky left-0 z-10 bg-slate-50 px-4 sm:px-6 py-3 min-w-44">
              Colaborador
            </th>
            <th
              v-for="m in monthLabels"
              :key="m"
              class="px-1.5 py-3 text-center min-w-12"
            >
              {{ m }}
            </th>
            <th class="px-3 py-3 text-right min-w-20">Total {{ selectedYear }}</th>
            <th
              v-if="matrixRows.some((r) => r.user.current_balance != null)"
              class="px-4 sm:px-6 py-3 text-right min-w-20"
            >
              Saldo
            </th>
          </tr>
        </thead>

        <tbody class="divide-y divide-slate-100">
          <tr v-if="matrixRows.length === 0">
            <td colspan="15" class="px-6 py-8 text-center text-xs text-slate-400">
              No hay colaboradores registrados para mostrar.
            </td>
          </tr>

          <tr
            v-for="row in matrixRows"
            :key="row.user.id"
            class="hover:bg-slate-50/60 transition-colors"
          >
            <!-- Nombre fijo a la izquierda en móvil -->
            <td class="sticky left-0 z-10 bg-white px-4 sm:px-6 py-2.5 whitespace-nowrap border-r border-slate-100">
              <div class="flex items-center gap-2">
                <span
                  class="w-2.5 h-2.5 rounded-full shrink-0"
                  :style="{ backgroundColor: row.user.color || '#ea580c' }"
                ></span>
                <span class="font-semibold text-slate-800 truncate max-w-36" :title="row.user.name">
                  {{ row.user.name }}
                </span>
                <span
                  v-if="row.user.is_generalist"
                  title="Generalista TI"
                  class="px-1.5 py-0.2 rounded text-[9px] font-bold bg-teal-50 text-teal-700 border border-teal-200/70"
                >
                  GEN
                </span>
              </div>
            </td>

            <!-- 12 celdas de calor -->
            <td
              v-for="(val, mIdx) in row.months"
              :key="mIdx"
              class="px-1 py-2 text-center"
            >
              <div
                :title="`${row.user.name} · ${monthLabels[mIdx]} ${selectedYear}: ${val} día(s)`"
                :class="[
                  'mx-auto w-10 h-7 rounded-lg border flex items-center justify-center tabular-nums text-[11px] transition-transform hover:scale-105 select-none',
                  getHeatCellClass(val)
                ]"
              >
                {{ formatCell(val) }}
              </div>
            </td>

            <!-- Total anual -->
            <td class="px-3 py-2.5 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">
              {{ row.yearTotal }}d
            </td>

            <!-- Saldo actual -->
            <td
              v-if="matrixRows.some((r) => r.user.current_balance != null)"
              class="px-4 sm:px-6 py-2.5 text-right font-bold text-orange-600 tabular-nums whitespace-nowrap"
            >
              {{ row.user.current_balance != null ? `${row.user.current_balance}d` : '—' }}
            </td>
          </tr>
        </tbody>

        <!-- Fila de totales por mes -->
        <tfoot v-if="matrixRows.length > 0" class="bg-slate-50/90 border-t border-slate-200/80 font-bold text-slate-700">
          <tr>
            <td class="sticky left-0 z-10 bg-slate-50 px-4 sm:px-6 py-2.5 text-[11px] uppercase tracking-wider text-slate-500 border-r border-slate-200/60">
              Total equipo
            </td>
            <td
              v-for="(mTotal, idx) in monthlyTotals"
              :key="idx"
              class="px-1 py-2.5 text-center text-[11px] tabular-nums text-slate-700"
            >
              {{ mTotal > 0 ? mTotal : '0' }}
            </td>
            <td class="px-3 py-2.5 text-right text-xs text-slate-900 tabular-nums">
              {{ grandTotal }}d
            </td>
            <td v-if="matrixRows.some((r) => r.user.current_balance != null)" class="px-4 sm:px-6 py-2.5"></td>
          </tr>
        </tfoot>
      </table>
    </div>

    <!-- Leyenda de intensidad -->
    <div class="px-4 sm:px-6 py-2.5 bg-slate-50/60 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
      <div class="flex items-center gap-1.5">
        <span>Intensidad:</span>
        <span class="inline-flex items-center gap-1">
          <span class="w-3.5 h-3.5 rounded bg-slate-50 border border-slate-200"></span> 0d
        </span>
        <span class="inline-flex items-center gap-1 ml-1">
          <span class="w-3.5 h-3.5 rounded bg-orange-100 border border-orange-200"></span> 0.5–1.5d
        </span>
        <span class="inline-flex items-center gap-1 ml-1">
          <span class="w-3.5 h-3.5 rounded bg-orange-300 border border-orange-400"></span> 2–3.5d
        </span>
        <span class="inline-flex items-center gap-1 ml-1">
          <span class="w-3.5 h-3.5 rounded bg-orange-500"></span> 4–6d
        </span>
        <span class="inline-flex items-center gap-1 ml-1">
          <span class="w-3.5 h-3.5 rounded bg-orange-700"></span> +6d
        </span>
      </div>

      <label class="inline-flex items-center gap-1.5 cursor-pointer select-none">
        <input
          v-model="onlyActiveUsers"
          type="checkbox"
          class="w-3.5 h-3.5 rounded border-slate-300 text-orange-600 accent-orange-600 cursor-pointer"
        />
        <span>Solo colaboradores activos</span>
      </label>
    </div>
  </div>
</template>