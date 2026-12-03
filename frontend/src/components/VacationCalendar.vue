<script setup>
import { ref, computed } from 'vue';

const props = defineProps({
  year: Number,
  month: Number,
  requests: Array,
  holidays: Array,
  usersList: Array,
  currentUserId: Number,
  isAdmin: Boolean
});

const emit = defineEmits(['prev-month', 'next-month', 'select-date', 'edit-request']);

const monthNames = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const weekDays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const weekDaysShort = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

const mobileSelectedDate = ref('');

const todayStr = computed(() => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
});

const holidayMap = computed(() => {
  const map = new Map();
  for (const h of props.holidays || []) {
    map.set(h.date, h);
  }
  return map;
});

function parseLocal(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function formatLocal(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getMondayKey(date) {
  const d = new Date(date);
  const diff = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - diff);
  return formatLocal(d);
}

/**
 * Evalúa por cada semana individual (Lun-Vie) si el registro tiene
 * 3 o más días hábiles efectivos (excluyendo feriados) para mostrar "+Fin".
 */
function hasWeekendRuleApplied(req) {
  if (req.leave_type !== 'VACATION' || !req.start_date || !req.end_date) return false;
  const start = parseLocal(req.start_date);
  const end = parseLocal(req.end_date);
  const daysPerWeek = new Map();

  const cursor = new Date(start);
  while (cursor <= end) {
    const dow = cursor.getDay();
    const iso = formatLocal(cursor);
    if (dow !== 0 && dow !== 6 && !holidayMap.value.has(iso)) {
      const weekKey = getMondayKey(cursor);
      daysPerWeek.set(weekKey, (daysPerWeek.get(weekKey) || 0) + 1);
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  for (const count of daysPerWeek.values()) {
    if (count >= 3) return true;
  }
  return false;
}

function isSundayIso(dateStr) {
  return parseLocal(dateStr).getDay() === 0;
}

function isSaturdayIso(dateStr) {
  return parseLocal(dateStr).getDay() === 6;
}

function isStandardNonWorkingIso(dateStr) {
  const dow = parseLocal(dateStr).getDay();
  return dow === 0 || dow === 6 || holidayMap.value.has(dateStr);
}

// Determina si una solicitud debe renderizarse en esa celda:
// - Domingos nunca.
// - Días hábiles normales siempre que estén dentro del rango.
// - Sábados y feriados solo si la solicitud fue registrada específicamente en ese día o empieza/termina allí.
function isReqVisibleOnCell(req, dateStr) {
  if (!req || dateStr < req.start_date || dateStr > req.end_date) return false;
  if (isSundayIso(dateStr)) return false;
  if (!isStandardNonWorkingIso(dateStr)) return true;
  return req.start_date === dateStr || req.end_date === dateStr;
}

function getRequestsForDate(dateStr) {
  if (isSundayIso(dateStr)) return [];
  return (props.requests || []).filter((req) => isReqVisibleOnCell(req, dateStr));
}

const flatDays = computed(() => {
  const firstDay = new Date(Date.UTC(props.year, props.month - 1, 1));
  const daysInMonth = new Date(Date.UTC(props.year, props.month, 0)).getUTCDate();
  const startOffset = (firstDay.getUTCDay() + 6) % 7;

  const list = [];
  for (let i = 0; i < startOffset; i++) list.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${props.year}-${String(props.month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dow = new Date(Date.UTC(props.year, props.month - 1, d)).getUTCDay();
    const isSunday = dow === 0;
    const isSaturday = dow === 6;
    const holiday = holidayMap.value.get(dateStr) || null;
    const isBlocked = isSunday;

    list.push({
      day: d,
      dateStr,
      isToday: dateStr === todayStr.value,
      isSunday,
      isSaturday,
      holiday,
      isBlocked,
      dayRequests: isBlocked ? [] : getRequestsForDate(dateStr)
    });
  }
  while (list.length % 7 !== 0) list.push(null);
  return list;
});

const weeks = computed(() => {
  const result = [];
  for (let w = 0; w < flatDays.value.length; w += 7) {
    const daysSlice = flatDays.value.slice(w, w + 7);
    // Columnas 0..5 corresponden a Lun..Sáb (solo domingo col 6 queda excluido)
    const activeDaysSlice = daysSlice.slice(0, 6).filter(Boolean);
    const weekStart = activeDaysSlice[0]?.dateStr;
    const weekEnd = activeDaysSlice[activeDaysSlice.length - 1]?.dateStr;

    const bars = [];
    let rowCount = 0;

    if (weekStart && weekEnd) {
      for (const req of props.requests || []) {
        if (req.end_date < weekStart || req.start_date > weekEnd) continue;

        const segments = [];
        let currentSeg = null;

        for (let colIdx = 0; colIdx < 6; colIdx++) {
          const cell = daysSlice[colIdx];
          const isCovered = cell && isReqVisibleOnCell(req, cell.dateStr);

          if (isCovered) {
            if (!currentSeg) {
              currentSeg = {
                startCol: colIdx + 1,
                endCol: colIdx + 1,
                firstDate: cell.dateStr,
                lastDate: cell.dateStr
              };
            } else {
              currentSeg.endCol = colIdx + 1;
              currentSeg.lastDate = cell.dateStr;
            }
          } else if (currentSeg) {
            segments.push(currentSeg);
            currentSeg = null;
          }
        }
        if (currentSeg) segments.push(currentSeg);

        if (segments.length > 0) {
          rowCount++;
          const includesWeekendBadge = hasWeekendRuleApplied(req);

          segments.forEach((seg, segIdx) => {
            bars.push({
              ...req,
              segmentKey: `${req.id}-${w}-${segIdx}`,
              gridRow: rowCount,
              startCol: seg.startCol,
              span: seg.endCol - seg.startCol + 1,
              continuesLeft: req.start_date < seg.firstDate,
              continuesRight: req.end_date > seg.lastDate,
              includesWeekendBadge
            });
          });
        }
      }
    }

    const minHeightPx = Math.max(118, 46 + rowCount * 28);
    result.push({ index: w / 7, days: daysSlice, bars, minHeightPx });
  }
  return result;
});

const mobileVisibleRequests = computed(() => {
  if (mobileSelectedDate.value) {
    return getRequestsForDate(mobileSelectedDate.value);
  }
  return props.requests || [];
});

function handleMobileDayTap(cell) {
  if (!cell || cell.isBlocked) return;
  if (mobileSelectedDate.value === cell.dateStr) {
    emit('select-date', cell.dateStr);
  } else {
    mobileSelectedDate.value = cell.dateStr;
  }
}

function handleDesktopDayClick(cell) {
  if (!cell || cell.isBlocked) return;
  emit('select-date', cell.dateStr);
}

function getTypeShortLabel(barOrType) {
  const type = typeof barOrType === 'string' ? barOrType : barOrType.leave_type;
  if (type === 'DAY_OFF') return 'Home';
  if (type === 'COMPENSATORY') return 'Comp.';
  if (typeof barOrType === 'object' && barOrType.includesWeekendBadge) {
    return 'Vac. +Fin';
  }
  return 'Vac.';
}

function getTypeFullLabel(type) {
  if (type === 'DAY_OFF') return 'Home Office';
  if (type === 'COMPENSATORY') return 'Compensatorio';
  return 'Vacaciones';
}
</script>

<template>
  <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
    <!-- Navegación del Mes -->
    <div class="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-100 bg-white">
      <button
        @click="mobileSelectedDate = ''; emit('prev-month')"
        class="inline-flex items-center justify-center gap-1.5 min-w-9.5 sm:min-w-0 px-2.5 sm:px-3 py-2 sm:py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 rounded-xl transition-all active:scale-[0.97] cursor-pointer"
        aria-label="Mes anterior"
      >
        <svg class="w-4 h-4 sm:w-3.5 sm:h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
        <span class="hidden sm:inline">Anterior</span>
      </button>

      <h2 class="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
        {{ monthNames[month - 1] }} <span class="text-slate-400 font-semibold tabular-nums">{{ year }}</span>
      </h2>

      <button
        @click="mobileSelectedDate = ''; emit('next-month')"
        class="inline-flex items-center justify-center gap-1.5 min-w-9.5 sm:min-w-0 px-2.5 sm:px-3 py-2 sm:py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 rounded-xl transition-all active:scale-[0.97] cursor-pointer"
        aria-label="Mes siguiente"
      >
        <span class="hidden sm:inline">Siguiente</span>
        <svg class="w-4 h-4 sm:w-3.5 sm:h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      </button>
    </div>

    <!-- Leyenda de Colaboradores -->
    <div class="flex items-center gap-2 px-4 sm:px-6 py-2.5 sm:py-3 text-xs border-b border-slate-100 bg-slate-50/40 overflow-x-auto sm:flex-wrap no-scrollbar">
      <span
        v-for="u in usersList"
        :key="u.id"
        class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-slate-200/80 shadow-2xs shrink-0"
      >
        <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: u.color }"></span>
        <span class="font-medium text-slate-700 whitespace-nowrap">{{ u.name }}</span>
        <span
          v-if="u.is_generalist"
          class="text-[10px] bg-teal-50 text-teal-700 border border-teal-200/70 px-1.5 py-0.2 rounded-full font-semibold"
        >
          Gen
        </span>
      </span>

      <span class="inline-flex items-center gap-1.5 sm:ml-auto px-2.5 py-1 rounded-full bg-purple-50/80 border border-purple-200/70 text-purple-700 font-medium shrink-0">
        <span class="w-2 h-2 rounded-full bg-purple-500"></span>
        Feriado / Sáb (reposición obligatoria)
      </span>
    </div>

    <!-- ========================================== -->
    <!-- VISTA MÓVIL (< md): Mini-Calendario + Agenda -->
    <!-- ========================================== -->
    <div class="md:hidden">
      <div class="grid grid-cols-7 bg-slate-50/80 text-center text-[11px] font-bold text-slate-400 py-2 border-b border-slate-200/70">
        <div v-for="(d, idx) in weekDaysShort" :key="d" :class="idx === 6 ? 'text-slate-300' : idx === 5 ? 'text-amber-600/80' : ''">
          {{ d }}
        </div>
      </div>

      <div class="grid grid-cols-7 divide-x divide-y divide-slate-100 border-b border-slate-200/70">
        <button
          v-for="(cell, idx) in flatDays"
          :key="idx"
          type="button"
          :disabled="!cell || cell.isBlocked"
          :title="
            cell?.holiday
              ? `Feriado: ${cell.holiday.description} (seleccionable con reposición)`
              : cell?.isSaturday
                ? 'Sábado (seleccionable con reposición)'
                : undefined
          "
          @click="handleMobileDayTap(cell)"
          :class="[
            'h-13 p-1 flex flex-col items-center justify-between transition-colors relative',
            !cell
              ? 'bg-slate-50/60'
              : cell.isSunday
                ? 'bg-slate-100/80 cursor-not-allowed'
                : cell.holiday
                  ? 'bg-purple-50/65 active:bg-purple-100/70 cursor-pointer'
                  : cell.isSaturday
                    ? 'bg-amber-50/45 active:bg-amber-100/60 cursor-pointer'
                    : 'active:bg-orange-50/60 cursor-pointer',
            cell && !cell.isBlocked && mobileSelectedDate === cell.dateStr
              ? 'bg-orange-50/80 ring-2 ring-inset ring-orange-500'
              : ''
          ]"
        >
          <template v-if="cell">
            <span
              :class="[
                'w-6 h-6 flex items-center justify-center text-xs font-semibold rounded-full tabular-nums',
                cell.isSunday
                  ? 'text-slate-300'
                  : cell.holiday
                    ? 'bg-purple-100 text-purple-700'
                    : cell.isSaturday
                      ? 'bg-amber-100/80 text-amber-800'
                      : cell.isToday
                        ? 'bg-orange-600 text-white shadow-xs'
                        : 'text-slate-700'
              ]"
            >
              {{ cell.day }}
            </span>

            <div v-if="!cell.isBlocked" class="flex items-center justify-center gap-0.5 h-2 max-w-full overflow-hidden">
              <span
                v-for="req in cell.dayRequests.slice(0, 4)"
                :key="req.id"
                class="w-1.5 h-1.5 rounded-full shrink-0"
                :style="{ backgroundColor: req.user_color || '#ea580c' }"
              ></span>
            </div>
          </template>
        </button>
      </div>

      <!-- Panel de detalle / Agenda móvil -->
      <div class="p-4 bg-slate-50/40 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div>
            <p class="text-xs font-bold text-slate-800">
              {{ mobileSelectedDate ? `Registros del ${mobileSelectedDate}` : `Todas las ausencias de ${monthNames[month - 1]}` }}
            </p>
            <p class="text-[11px] text-slate-400">
              {{ mobileSelectedDate ? 'Toca de nuevo el día o usa el botón para agendar' : 'Toca un día para filtrar (sábados y feriados exigen reposición)' }}
            </p>
          </div>

          <div class="flex items-center gap-1.5">
            <button
              v-if="mobileSelectedDate"
              @click="mobileSelectedDate = ''"
              class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 cursor-pointer"
            >
              Ver mes
            </button>
            <button
              v-if="mobileSelectedDate"
              @click="emit('select-date', mobileSelectedDate)"
              class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-orange-600 shadow-2xs cursor-pointer"
            >
              + Agendar
            </button>
          </div>
        </div>

        <div v-if="mobileVisibleRequests.length === 0" class="py-6 text-center text-xs text-slate-400 bg-white rounded-xl border border-slate-200/70">
          Sin ausencias registradas en {{ mobileSelectedDate ? 'esta fecha' : 'este mes' }}.
        </div>

        <div v-else class="space-y-2">
          <div
            v-for="req in mobileVisibleRequests"
            :key="req.id"
            @click="(req.user_id === currentUserId || isAdmin) && emit('edit-request', req)"
            :class="[
              'bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs flex items-center justify-between gap-3',
              (req.user_id === currentUserId || isAdmin) ? 'active:scale-[0.99] cursor-pointer' : ''
            ]"
          >
            <div class="flex items-center gap-3 min-w-0">
              <span
                class="w-3 h-8 rounded-full shrink-0"
                :style="{ backgroundColor: req.user_color || '#ea580c' }"
              ></span>
              <div class="min-w-0">
                <p class="text-xs font-bold text-slate-900 truncate">{{ req.user_name }}</p>
                <p class="text-[11px] text-slate-500 tabular-nums mt-0.5">
                  {{ req.start_date === req.end_date ? req.start_date : `${req.start_date} → ${req.end_date}` }}
                </p>
              </div>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <span class="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-700">
                {{ getTypeFullLabel(req.leave_type) }}
              </span>
              <svg
                v-if="req.user_id === currentUserId || isAdmin"
                class="w-4 h-4 text-slate-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                stroke-width="2"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ================================================= -->
    <!-- VISTA ESCRITORIO (md+): Cuadrícula Semanal Completa -->
    <!-- ================================================= -->
    <div class="hidden md:block">
      <div class="grid grid-cols-7 bg-slate-50/80 text-center text-[11px] font-bold uppercase tracking-wider text-slate-400 py-2.5 border-b border-slate-200/70">
        <div v-for="(d, idx) in weekDays" :key="d" :class="idx === 6 ? 'text-slate-300' : idx === 5 ? 'text-amber-600/80' : ''">
          {{ d }}
        </div>
      </div>

      <div class="divide-y divide-slate-100">
        <div
          v-for="week in weeks"
          :key="week.index"
          class="relative"
          :style="{ minHeight: `${week.minHeightPx}px` }"
        >
          <div
            class="grid grid-cols-7 divide-x divide-slate-100"
            :style="{ minHeight: `${week.minHeightPx}px` }"
          >
            <div
              v-for="(cell, idx) in week.days"
              :key="idx"
              @click="handleDesktopDayClick(cell)"
              :title="
                cell?.holiday
                  ? `Feriado: ${cell.holiday.description} (seleccionable con día de reposición)`
                  : cell?.isSaturday
                    ? 'Sábado (seleccionable con día de reposición)'
                    : cell?.isSunday
                      ? 'Domingo no laborable'
                      : undefined
              "
              :class="[
                'group p-2 flex flex-col justify-between transition-colors',
                !cell
                  ? 'bg-slate-50/60'
                  : cell.isSunday
                    ? 'bg-slate-100/75 cursor-not-allowed select-none'
                    : cell.holiday
                      ? 'bg-purple-50/45 hover:bg-purple-100/50 cursor-pointer'
                      : cell.isSaturday
                        ? 'bg-amber-50/35 hover:bg-amber-100/40 cursor-pointer'
                        : 'hover:bg-orange-50/35 cursor-pointer'
              ]"
            >
              <template v-if="cell">
                <div class="flex items-center justify-between">
                  <span
                    :class="[
                      'w-6 h-6 flex items-center justify-center text-xs font-semibold rounded-full tabular-nums transition-colors',
                      cell.isSunday
                        ? 'text-slate-300'
                        : cell.holiday
                          ? 'bg-purple-100 text-purple-700'
                          : cell.isSaturday
                            ? 'bg-amber-100/80 text-amber-800'
                            : cell.isToday
                              ? 'bg-orange-600 text-white shadow-xs shadow-orange-600/30'
                              : 'text-slate-700 group-hover:bg-slate-100'
                    ]"
                  >
                    {{ cell.day }}
                  </span>

                  <span
                    v-if="!cell.isBlocked"
                    class="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-orange-600 text-xs font-bold transition-opacity px-1"
                    :title="cell.holiday || cell.isSaturday ? 'Agendar con día de reposición' : 'Agendar este día'"
                  >
                    +
                  </span>
                </div>

                <div
                  v-if="cell.holiday"
                  class="mt-auto text-[10px] font-medium leading-tight px-2 py-1 rounded-lg bg-purple-100/80 text-purple-700 border border-purple-200/80 truncate"
                  :title="cell.holiday.description"
                >
                  {{ cell.holiday.description }}
                </div>
              </template>
            </div>
          </div>

          <!-- Barras divididas por tramos activos -->
          <div
            v-if="week.bars.length > 0"
            class="absolute inset-x-0 top-9 px-1 grid grid-cols-7 gap-y-1.5 pointer-events-none"
          >
            <div
              v-for="bar in week.bars"
              :key="bar.segmentKey"
              :style="{
                gridColumn: `${bar.startCol} / span ${bar.span}`,
                gridRow: bar.gridRow,
                backgroundColor: bar.user_color || '#ea580c'
              }"
              @click.stop="(bar.user_id === currentUserId || isAdmin) && emit('edit-request', bar)"
              :class="[
                'pointer-events-auto text-[11px] text-white font-semibold px-2.5 py-1 truncate shadow-2xs transition-all flex items-center justify-between gap-1.5 ring-1 ring-inset ring-black/10',
                bar.continuesLeft ? 'rounded-l-none' : 'rounded-l-lg ml-0.5',
                bar.continuesRight ? 'rounded-r-none' : 'rounded-r-lg mr-0.5',
                (bar.user_id === currentUserId || isAdmin) ? 'cursor-pointer hover:brightness-95 active:scale-[0.99]' : ''
              ]"
              :title="`${bar.user_name} · ${getTypeShortLabel(bar)} (${bar.start_date} al ${bar.end_date})`"
            >
              <span class="truncate">{{ bar.user_name }}</span>
              <span class="text-[10px] font-bold bg-black/20 backdrop-blur-2xs px-1.5 py-0.2 rounded-md shrink-0">
                {{ getTypeShortLabel(bar) }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>