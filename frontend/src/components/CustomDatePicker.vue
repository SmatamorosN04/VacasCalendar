<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';

const props = defineProps({
  modelValue: { type: String, default: '' },
  min: { type: String, default: '' },
  placeholder: { type: String, default: 'Seleccionar fecha' },
  align: { type: String, default: 'left' },
  holidays: { type: Array, default: () => [] },
  allowNonWorking: { type: Boolean, default: true }
});

const emit = defineEmits(['update:modelValue']);

const isOpen = ref(false);
const containerRef = ref(null);

const monthNames = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const weekDays = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];

const holidayMap = computed(() => {
  const map = new Map();
  for (const h of props.holidays || []) {
    if (typeof h === 'string') {
      map.set(h, 'Feriado');
    } else if (h?.date) {
      map.set(h.date, h.description || 'Feriado');
    }
  }
  return map;
});

function parseLocal(iso) {
  if (!iso) return new Date();
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function formatLocal(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const todayDate = new Date();
const todayIso = formatLocal(todayDate);
const isTodayBlocked = computed(() => {
  const dow = todayDate.getDay();
  if (dow === 0) return true;
  if (!props.allowNonWorking && (dow === 6 || holidayMap.value.has(todayIso))) return true;
  return false;
});

const initial = parseLocal(props.modelValue || props.min || todayIso);
const viewYear = ref(initial.getFullYear());
const viewMonth = ref(initial.getMonth());

watch(
  () => props.modelValue,
  (val) => {
    if (val) {
      const d = parseLocal(val);
      viewYear.value = d.getFullYear();
      viewMonth.value = d.getMonth();
    }
  }
);

const formattedDisplay = computed(() => {
  if (!props.modelValue) return props.placeholder;
  const [y, m, d] = props.modelValue.split('-');
  return `${d}/${m}/${y}`;
});

const calendarDays = computed(() => {
  const firstDay = new Date(viewYear.value, viewMonth.value, 1);
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(viewYear.value, viewMonth.value + 1, 0).getDate();

  const cells = [];
  for (let i = 0; i < startOffset; i++) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const dateObj = new Date(viewYear.value, viewMonth.value, day);
    const iso = formatLocal(dateObj);
    const dow = dateObj.getDay();
    const isSunday = dow === 0;
    const isSaturday = dow === 6;
    const holidayDesc = holidayMap.value.get(iso) || null;
    const isBeforeMin = Boolean(props.min && iso < props.min);

    const blockedByNonWorking =
      !props.allowNonWorking && (isSaturday || Boolean(holidayDesc));

    cells.push({
      day,
      iso,
      isSunday,
      isSaturday,
      holidayDesc,
      disabled: isSunday || blockedByNonWorking || isBeforeMin
    });
  }
  return cells;
});

function prevMonth() {
  if (viewMonth.value === 0) {
    viewMonth.value = 11;
    viewYear.value--;
  } else {
    viewMonth.value--;
  }
}

function nextMonth() {
  if (viewMonth.value === 11) {
    viewMonth.value = 0;
    viewYear.value++;
  } else {
    viewMonth.value++;
  }
}

function selectDate(cell) {
  if (!cell || cell.disabled) return;
  emit('update:modelValue', cell.iso);
  isOpen.value = false;
}

function selectToday() {
  if (isTodayBlocked.value || (props.min && todayIso < props.min)) return;
  emit('update:modelValue', todayIso);
  isOpen.value = false;
}

function handleClickOutside(e) {
  if (containerRef.value && !containerRef.value.contains(e.target)) {
    isOpen.value = false;
  }
}

onMounted(() => document.addEventListener('mousedown', handleClickOutside));
onBeforeUnmount(() => document.removeEventListener('mousedown', handleClickOutside));
</script>

<template>
  <div ref="containerRef" class="relative">
    <button
      type="button"
      @click="isOpen = !isOpen"
      :class="[
        'w-full flex items-center justify-between px-3.5 py-2.5 sm:py-2 rounded-xl text-sm tabular-nums border transition-all cursor-pointer outline-none',
        isOpen
          ? 'bg-white border-orange-500 ring-2 ring-orange-500/20 text-slate-900'
          : 'bg-slate-50/80 hover:bg-slate-100/70 border-slate-200/90 text-slate-800'
      ]"
    >
      <span :class="modelValue ? 'font-medium text-slate-800' : 'text-slate-400'">
        {{ formattedDisplay }}
      </span>
      <svg class="w-4 h-4 text-orange-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
        <path stroke-linecap="round" stroke-linejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    </button>

    <div
      v-if="isOpen"
      :class="[
        'absolute z-50 mt-1.5 w-64 sm:w-68 max-w-[calc(100vw-3rem)] bg-white rounded-2xl shadow-xl shadow-slate-900/15 border border-slate-200/90 p-3.5 select-none',
        align === 'right' ? 'right-0' : 'left-0'
      ]"
    >
      <div class="flex items-center justify-between mb-3">
        <button
          type="button"
          @click="prevMonth"
          class="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>

        <span class="text-xs font-bold text-slate-800 tracking-tight">
          {{ monthNames[viewMonth] }} {{ viewYear }}
        </span>

        <button
          type="button"
          @click="nextMonth"
          class="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>

      <div class="grid grid-cols-7 gap-1 mb-1 text-center">
        <span
          v-for="(wd, idx) in weekDays"
          :key="wd"
          :class="[
            'text-[11px] font-semibold py-1',
            idx === 6 ? 'text-slate-300' : idx === 5 && !allowNonWorking ? 'text-slate-300' : 'text-slate-400'
          ]"
        >
          {{ wd }}
        </span>
      </div>

      <div class="grid grid-cols-7 gap-1">
        <template v-for="(cell, idx) in calendarDays" :key="idx">
          <span v-if="!cell" class="h-8"></span>
          <button
            v-else
            type="button"
            :disabled="cell.disabled"
            :title="
              cell.holidayDesc
                ? `Feriado: ${cell.holidayDesc}${allowNonWorking ? ' (requiere día de reposición)' : ''}`
                : cell.isSaturday
                  ? (allowNonWorking ? 'Sábado (requiere día de reposición)' : 'Sábado no seleccionable como reposición')
                  : cell.isSunday
                    ? 'Domingo no seleccionable'
                    : undefined
            "
            @click="selectDate(cell)"
            :class="[
              'h-8 rounded-lg text-xs font-medium tabular-nums transition-all flex items-center justify-center',
              cell.disabled
                ? cell.holidayDesc
                  ? 'bg-purple-100/80 text-purple-400 cursor-not-allowed'
                  : 'text-slate-300 cursor-not-allowed bg-slate-50/60'
                : cell.iso === modelValue
                  ? 'bg-orange-600 text-white font-bold shadow-xs cursor-pointer'
                  : cell.holidayDesc
                    ? 'bg-purple-100 text-purple-800 font-semibold hover:bg-purple-200 cursor-pointer'
                    : cell.isSaturday
                      ? 'bg-amber-50 text-amber-800 font-semibold hover:bg-amber-100 cursor-pointer'
                      : cell.iso === todayIso
                        ? 'bg-orange-50 text-orange-700 font-bold ring-1 ring-orange-300 hover:bg-orange-100 cursor-pointer'
                        : 'text-slate-700 hover:bg-slate-100 cursor-pointer'
            ]"
          >
            {{ cell.day }}
          </button>
        </template>
      </div>

      <div class="flex items-center justify-between pt-2.5 mt-2.5 border-t border-slate-100">
        <button
          type="button"
          @click="selectToday"
          :disabled="isTodayBlocked || Boolean(min && todayIso < min)"
          class="text-[11px] font-semibold text-orange-600 hover:text-orange-700 disabled:text-slate-300 disabled:cursor-not-allowed cursor-pointer"
        >
          Hoy
        </button>
        <button
          type="button"
          @click="isOpen = false"
          class="text-[11px] font-medium text-slate-400 hover:text-slate-600 cursor-pointer"
        >
          Cerrar
        </button>
      </div>
    </div>
  </div>
</template>