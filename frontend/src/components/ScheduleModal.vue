<script setup>
import { ref, computed, watch } from 'vue';
import { api } from '../api/client.js';
import CustomDatePicker from './CustomDatePicker.vue';
import { downloadIcsEvent } from '../utils/exportHelpers.js';

const props = defineProps({
  open: Boolean,
  initialDate: { type: String, default: '' },
  editRequest: { type: Object, default: null },
  currentUser: { type: Object, required: true },
  usersList: { type: Array, default: () => [] },
  holidays: { type: Array, default: () => [] }
});
const emit = defineEmits(['close', 'saved']);

const isSuperAdmin = computed(() => props.currentUser?.role === 'SUPERADMIN');
const isAdminOrSuperAdmin = computed(
  () => props.currentUser?.role === 'ADMIN' || props.currentUser?.role === 'SUPERADMIN'
);

const targetUserId = ref(null);
const leaveType = ref('VACATION');
const isMultiDay = ref(false);
const startDate = ref('');
const endDate = ref('');
const chargedDays = ref(1);
const addedToWorkday = ref(false);
const notes = ref('');
const preview = ref(null);
const loadingPreview = ref(false);
const saving = ref(false);
const error = ref('');

// Fechas de reposición obligatorias cuando se selecciona un sábado o feriado
const replacementDates = ref([]);

const updatingFromDays = ref(false);
let debounceTimer = null;

function getWorkdayStorageKey(id) {
  return `workday_added_req_${id}`;
}

function readWorkdayFlag(req) {
  if (!req) return false;
  if (typeof req.added_to_workday === 'boolean') return req.added_to_workday;
  if (req.id != null) {
    return localStorage.getItem(getWorkdayStorageKey(req.id)) === 'true';
  }
  return false;
}

function writeWorkdayFlag(id, value) {
  if (id == null) return;
  localStorage.setItem(getWorkdayStorageKey(id), value ? 'true' : 'false');
}

function removeWorkdayFlag(id) {
  if (id == null) return;
  localStorage.removeItem(getWorkdayStorageKey(id));
}

const resolvedTargetName = computed(() => {
  if (props.editRequest?.user_name) return props.editRequest.user_name;
  const found = props.usersList.find((u) => u.id === targetUserId.value);
  if (found?.name) return found.name;
  return props.currentUser?.name || '';
});

const holidayMap = computed(() => {
  const map = new Map();
  for (const h of props.holidays || []) {
    if (typeof h === 'string') map.set(h, 'Feriado');
    else if (h?.date) map.set(h.date, h.description || 'Feriado');
  }
  return map;
});

const holidaySet = computed(() => new Set(holidayMap.value.keys()));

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

// Solo el domingo sigue bloqueado por defecto; sábados y feriados SÍ son seleccionables
function skipSundayIfNeeded(iso) {
  if (!iso) return iso;
  const d = parseLocal(iso);
  if (d.getDay() === 0) {
    d.setDate(d.getDate() + 1);
  }
  return formatLocal(d);
}

// Siguiente día hábil válido (Lun-Vie y no feriado) para sugerir reposición
function nextBusinessDay(iso) {
  const base = iso ? parseLocal(iso) : new Date();
  const cursor = new Date(base);
  cursor.setDate(cursor.getDate() + 1);
  let safety = 0;
  while (
    (cursor.getDay() === 0 || cursor.getDay() === 6 || holidaySet.value.has(formatLocal(cursor))) &&
    safety < 60
  ) {
    cursor.setDate(cursor.getDate() + 1);
    safety++;
  }
  return formatLocal(cursor);
}

function isBusinessDay(iso) {
  if (!iso) return false;
  const d = parseLocal(iso);
  const dow = d.getDay();
  return dow !== 0 && dow !== 6 && !holidaySet.value.has(iso);
}

// Detecta sábados y feriados dentro del día o rango seleccionado
const workedSpecialDays = computed(() => {
  if (!startDate.value) return [];
  const finalEnd = isMultiDay.value ? endDate.value : startDate.value;
  if (!finalEnd || finalEnd < startDate.value) return [];

  const list = [];
  const cursor = parseLocal(startDate.value);
  const end = parseLocal(finalEnd);

  while (cursor <= end) {
    const iso = formatLocal(cursor);
    const dow = cursor.getDay();
    const isHoliday = holidaySet.value.has(iso);
    const isSaturday = dow === 6;

    if (isSaturday || isHoliday) {
      list.push({
        date: iso,
        reason: isHoliday
          ? `Feriado (${holidayMap.value.get(iso)})`
          : 'Sábado laborado'
      });
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return list;
});

// Bloquea Vacaciones y Home Office cuando se selecciona un sábado o feriado
const lockToCompensatoryOnly = computed(() => workedSpecialDays.value.length > 0);

const requiresReplacement = computed(
  () => !props.editRequest && workedSpecialDays.value.length > 0
);

const replacementValidationError = computed(() => {
  if (!requiresReplacement.value) return '';

  const needed = workedSpecialDays.value.length;
  if (replacementDates.value.length < needed) {
    return 'Debes asignar una fecha de reposición para cada sábado o feriado trabajado.';
  }

  const seen = new Set();
  for (let i = 0; i < needed; i++) {
    const repDate = replacementDates.value[i];
    if (!repDate) {
      return `Selecciona el día de reposición correspondiente al ${workedSpecialDays.value[i].date}.`;
    }
    if (!isBusinessDay(repDate)) {
      return `La fecha de reposición (${repDate}) debe ser un día hábil (Lunes a Viernes no feriado).`;
    }
    if (seen.has(repDate)) {
      return `No puedes repetir la misma fecha de reposición (${repDate}).`;
    }
    seen.add(repDate);
  }
  return '';
});

function selectLeaveType(type) {
  if (lockToCompensatoryOnly.value && type !== 'COMPENSATORY') return;
  leaveType.value = type;
}

function handleDownloadIcs() {
  if (!startDate.value) return;
  const finalEndDate = isMultiDay.value ? endDate.value : startDate.value;
  downloadIcsEvent(
    {
      id: props.editRequest?.id,
      start_date: startDate.value,
      end_date: finalEndDate,
      leave_type: leaveType.value,
      charged_days: leaveType.value === 'VACATION' ? Number(chargedDays.value) : 0,
      notes: notes.value.trim()
    },
    resolvedTargetName.value
  );
}

function getMondayKey(date) {
  const d = new Date(date);
  const diff = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - diff);
  return formatLocal(d);
}

function evaluateRangeRule(startIso, endIso) {
  if (!startIso || !endIso || endIso < startIso) {
    return { calculated_days: 0, weekends_counted: false, business_days: 0 };
  }

  const start = parseLocal(startIso);
  const end = parseLocal(endIso);
  let businessDays = 0;
  const daysPerWeek = new Map();

  const cursor = new Date(start);
  while (cursor <= end) {
    const dow = cursor.getDay();
    const iso = formatLocal(cursor);
    if (dow !== 0 && dow !== 6 && !holidaySet.value.has(iso)) {
      businessDays++;
      const weekKey = getMondayKey(cursor);
      daysPerWeek.set(weekKey, (daysPerWeek.get(weekKey) || 0) + 1);
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  let weekendBonusDays = 0;
  for (const count of daysPerWeek.values()) {
    if (count >= 3) {
      weekendBonusDays += 2;
    }
  }

  const weekendsCounted = weekendBonusDays > 0;
  const calculatedDays = businessDays + weekendBonusDays;

  return {
    calculated_days: calculatedDays,
    weekends_counted: weekendsCounted,
    business_days: businessDays
  };
}

function calculateEndDateFromDays(startStr, days) {
  if (!startStr || !days || days <= 0) return startStr;

  const targetUnits = Math.ceil(Number(days));
  const cursor = parseLocal(startStr);
  const daysPerWeek = new Map();
  let businessDays = 0;
  let lastWorkDate = startStr;
  let safety = 0;

  while (safety < 365) {
    const dow = cursor.getDay();
    const iso = formatLocal(cursor);

    if (dow !== 0 && dow !== 6 && !holidaySet.value.has(iso)) {
      businessDays++;
      lastWorkDate = iso;
      const weekKey = getMondayKey(cursor);
      daysPerWeek.set(weekKey, (daysPerWeek.get(weekKey) || 0) + 1);

      let bonus = 0;
      for (const count of daysPerWeek.values()) {
        if (count >= 3) bonus += 2;
      }

      if (businessDays + bonus >= targetUnits) {
        return lastWorkDate;
      }
    }

    cursor.setDate(cursor.getDate() + 1);
    safety++;
  }

  return lastWorkDate;
}

function schedulePreview(delay = 250) {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    fetchPreview();
  }, delay);
}

// Sincroniza fechas de reposición y fuerza COMPENSATORY cuando se selecciona sábado o feriado
watch(
  workedSpecialDays,
  (specials) => {
    if (specials.length > 0 && leaveType.value !== 'COMPENSATORY') {
      leaveType.value = 'COMPENSATORY';
    }

    if (props.editRequest) {
      replacementDates.value = [];
      return;
    }

    const nextArr = [];
    let lastSuggested = endDate.value || startDate.value;
    for (let i = 0; i < specials.length; i++) {
      if (replacementDates.value[i] && isBusinessDay(replacementDates.value[i])) {
        nextArr.push(replacementDates.value[i]);
        lastSuggested = replacementDates.value[i];
      } else {
        const suggested = nextBusinessDay(
          specials[i].date > lastSuggested ? specials[i].date : lastSuggested
        );
        nextArr.push(suggested);
        lastSuggested = suggested;
      }
    }
    replacementDates.value = nextArr;
  },
  { immediate: true }
);

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    error.value = '';
    preview.value = null;
    updatingFromDays.value = false;

    if (props.editRequest) {
      targetUserId.value = props.editRequest.user_id;
      startDate.value = skipSundayIfNeeded(props.editRequest.start_date);
      endDate.value = skipSundayIfNeeded(props.editRequest.end_date);
      isMultiDay.value = startDate.value !== endDate.value;
      const editHasSpecial = !isBusinessDay(startDate.value) || !isBusinessDay(endDate.value);
      leaveType.value = editHasSpecial ? 'COMPENSATORY' : (props.editRequest.leave_type || 'VACATION');
      chargedDays.value = editHasSpecial ? 0 : props.editRequest.charged_days;
      addedToWorkday.value = readWorkdayFlag(props.editRequest);
      notes.value = props.editRequest.notes || '';
      replacementDates.value = [];
    } else {
      const hasCurrentInList = props.usersList.some((u) => u.id === props.currentUser.id);
      targetUserId.value =
        hasCurrentInList || props.usersList.length === 0
          ? props.currentUser.id
          : props.usersList[0].id;
      const baseDate = skipSundayIfNeeded(props.initialDate || formatLocal(new Date()));
      const baseIsSpecial = !isBusinessDay(baseDate);
      leaveType.value = baseIsSpecial ? 'COMPENSATORY' : 'VACATION';
      isMultiDay.value = false;
      startDate.value = baseDate;
      endDate.value = baseDate;
      chargedDays.value = baseIsSpecial ? 0 : 1;
      addedToWorkday.value = false;
      notes.value = '';
    }
    fetchPreview();
  }
);

watch(isMultiDay, (multi) => {
  if (!props.open || !startDate.value) return;
  if (!multi) {
    endDate.value = startDate.value;
  } else if (endDate.value <= startDate.value) {
    const next = parseLocal(startDate.value);
    next.setDate(next.getDate() + 1);
    endDate.value = skipSundayIfNeeded(formatLocal(next));
  }
});

watch(startDate, (newStart) => {
  if (!props.open || !newStart) return;
  const safeStart = skipSundayIfNeeded(newStart);
  if (safeStart !== newStart) {
    startDate.value = safeStart;
    return;
  }
  if (!isMultiDay.value || endDate.value < safeStart) {
    endDate.value = safeStart;
  }
});

watch([startDate, endDate, leaveType, targetUserId], () => {
  if (!props.open || !startDate.value || !endDate.value) return;

  if (!isMultiDay.value && endDate.value !== startDate.value) {
    endDate.value = startDate.value;
    return;
  }

  if (endDate.value < startDate.value) {
    endDate.value = startDate.value;
    return;
  }

  schedulePreview(updatingFromDays.value ? 250 : 0);
});

watch(chargedDays, (newDays) => {
  if (!props.open || leaveType.value !== 'VACATION') return;
  if (!startDate.value || !newDays || Number(newDays) < 0.5) return;

  if (Number(newDays) > 1 && !isMultiDay.value) {
    isMultiDay.value = true;
  }

  const newEnd = calculateEndDateFromDays(startDate.value, Number(newDays));
  if (newEnd && newEnd !== endDate.value) {
    updatingFromDays.value = true;
    endDate.value = newEnd;
  }
});

async function fetchPreview() {
  if (!startDate.value || !endDate.value) return;
  loadingPreview.value = true;
  error.value = '';

  try {
    const res = await api('/vacations/preview', {
      method: 'POST',
      body: {
        start_date: startDate.value,
        end_date: endDate.value,
        leave_type: leaveType.value,
        target_user_id: targetUserId.value,
        exclude_request_id: props.editRequest?.id
      }
    });

    const localRule = evaluateRangeRule(startDate.value, endDate.value);
    const mergedPreview = {
      ...res,
      calculated_days: localRule.calculated_days,
      weekends_counted: localRule.weekends_counted
    };
    preview.value = mergedPreview;

    if (leaveType.value === 'VACATION' && !updatingFromDays.value) {
      if (!props.editRequest || startDate.value !== props.editRequest.start_date || endDate.value !== props.editRequest.end_date) {
        chargedDays.value = mergedPreview.calculated_days > 0 ? mergedPreview.calculated_days : 0.5;
      }
    } else if (leaveType.value !== 'VACATION') {
      chargedDays.value = 0;
    }
  } catch (err) {
    error.value = err.message;
  } finally {
    loadingPreview.value = false;
    updatingFromDays.value = false;
  }
}

async function handleSubmit() {
  if (!preview.value?.available) return;
  if (replacementValidationError.value) {
    error.value = replacementValidationError.value;
    return;
  }

  saving.value = true;
  error.value = '';
  try {
    const finalEndDate = isMultiDay.value ? endDate.value : startDate.value;

    const repSummary = requiresReplacement.value
      ? ` [Reposición: ${replacementDates.value.join(', ')}]`
      : '';
    const baseNote = notes.value.trim();
    const mainNotes = `${baseNote}${repSummary}`.trim() || undefined;

    const payload = {
      start_date: startDate.value,
      end_date: finalEndDate,
      leave_type: leaveType.value,
      charged_days: leaveType.value === 'VACATION' ? Number(chargedDays.value) : 0,
      target_user_id: targetUserId.value,
      notes: mainNotes,
      ...(requiresReplacement.value ? { replacement_dates: replacementDates.value } : {})
    };

    const res = props.editRequest
      ? await api(`/vacations/${props.editRequest.id}`, { method: 'PUT', body: payload })
      : await api('/vacations', { method: 'POST', body: payload });

    const savedId = res?.request_id ?? res?.id ?? props.editRequest?.id;
    if (savedId != null) {
      writeWorkdayFlag(savedId, addedToWorkday.value);
    }
    if (Array.isArray(res?.replacement_request_ids)) {
      for (const repId of res.replacement_request_ids) {
        writeWorkdayFlag(repId, addedToWorkday.value);
      }
    }

    emit('saved', {
      userId: res.user_id,
      newBalance: res.current_balance,
      requestId: savedId,
      addedToWorkday: addedToWorkday.value
    });
    emit('close');
  } catch (err) {
    error.value = err.message;
  } finally {
    saving.value = false;
  }
}

async function handleCancelRequest() {
  if (!props.editRequest) return;
  const targetName =
    props.editRequest.user_name ||
    (props.editRequest.user_id === props.currentUser?.id ? props.currentUser.name : 'este usuario');
  if (!confirm(`¿Eliminar este registro de ${targetName} y liberar los días?`)) return;
  saving.value = true;
  try {
    const res = await api(`/vacations/${props.editRequest.id}/cancel`, { method: 'PATCH' });
    removeWorkdayFlag(props.editRequest.id);
    emit('saved', { userId: res.user_id, newBalance: res.current_balance });
    emit('close');
  } catch (err) {
    error.value = err.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div
    v-if="open"
    @click.self="emit('close')"
    class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/35 backdrop-blur-xs p-0 sm:px-4"
  >
    <div class="animate-modal bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl shadow-slate-900/15 max-w-md w-full p-5 sm:p-6 border border-slate-200/80 max-h-[92dvh] overflow-y-auto">
      <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto mb-3 sm:hidden"></div>

      <div class="flex justify-between items-center pb-3.5 sm:pb-4 mb-4 sm:mb-5 border-b border-slate-100">
        <div>
          <h2 class="text-base font-bold text-slate-900 tracking-tight">
            {{
              editRequest
                ? `Editar Registro (${editRequest.user_name || (editRequest.user_id === currentUser?.id ? currentUser.name : '')})`
                : 'Agendar en Calendario'
            }}
          </h2>
          <p class="text-xs text-slate-400 mt-0.5">Selecciona el día o rango a agendar</p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button
            v-if="startDate"
            type="button"
            @click="handleDownloadIcs"
            title="Descargar evento para Outlook o Google Calendar (.ics)"
            class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-slate-100 hover:bg-slate-200/80 text-slate-700 transition-colors cursor-pointer"
          >
            <svg class="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            <span>.ics</span>
          </button>

          <button
            @click="emit('close')"
            class="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      <form @submit.prevent="handleSubmit" class="space-y-4">
        <div v-if="isAdminOrSuperAdmin && !editRequest && usersList.length > 0">
          <label class="block text-xs font-semibold text-slate-600 mb-1.5">Colaborador</label>
          <select
            v-model="targetUserId"
            class="w-full px-3.5 py-2.5 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-sm text-slate-800 outline-none transition-all"
          >
            <option v-for="u in usersList" :key="u.id" :value="u.id">
              {{ u.name }}{{ isSuperAdmin && u.area_code ? ` · ${u.area_code}` : '' }} ({{ u.username }})
            </option>
          </select>
        </div>

        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1.5">Tipo de Ausencia</label>
          <div class="grid grid-cols-3 gap-1 bg-slate-100/90 p-1 rounded-xl border border-slate-200/60">
            <button
              type="button"
              :disabled="lockToCompensatoryOnly"
              :title="lockToCompensatoryOnly ? 'Bloqueado: los sábados y feriados solo aplican como Compensatorio' : undefined"
              @click="selectLeaveType('VACATION')"
              :class="[
                'py-2 px-1.5 sm:px-2 rounded-lg text-xs font-semibold transition-all truncate',
                lockToCompensatoryOnly
                  ? 'opacity-40 cursor-not-allowed text-slate-400'
                  : leaveType === 'VACATION'
                    ? 'bg-emerald-600 text-white shadow-xs cursor-pointer'
                    : 'text-slate-600 hover:text-slate-900 cursor-pointer'
              ]"
            >
              Vacaciones
            </button>
            <button
              type="button"
              :disabled="lockToCompensatoryOnly"
              :title="lockToCompensatoryOnly ? 'Bloqueado: los sábados y feriados solo aplican como Compensatorio' : undefined"
              @click="selectLeaveType('DAY_OFF')"
              :class="[
                'py-2 px-1.5 sm:px-2 rounded-lg text-xs font-semibold transition-all truncate',
                lockToCompensatoryOnly
                  ? 'opacity-40 cursor-not-allowed text-slate-400'
                  : leaveType === 'DAY_OFF'
                    ? 'bg-amber-500 text-white shadow-xs cursor-pointer'
                    : 'text-slate-600 hover:text-slate-900 cursor-pointer'
              ]"
            >
              Home Office
            </button>
            <button
              type="button"
              @click="selectLeaveType('COMPENSATORY')"
              :class="[
                'py-2 px-1.5 sm:px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer truncate',
                leaveType === 'COMPENSATORY'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              ]"
            >
              Compensatorio
            </button>
          </div>
          <p v-if="lockToCompensatoryOnly" class="text-[11px] text-sky-700 font-medium mt-1.5">
            Al incluir un sábado o feriado, solo está habilitada la modalidad <strong>Compensatorio</strong> con día de reposición.
          </p>
        </div>

        <div class="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80">
          <label for="multiDayCheck" class="flex items-center gap-2.5 cursor-pointer select-none">
            <input
              id="multiDayCheck"
              v-model="isMultiDay"
              type="checkbox"
              class="w-4 h-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500/30 accent-orange-600 cursor-pointer"
            />
            <span class="text-xs font-semibold text-slate-700">Varios días (rango de fechas)</span>
          </label>
          <span class="text-[11px] font-medium text-slate-400">
            {{ isMultiDay ? 'Rango' : '1 día' }}
          </span>
        </div>

        <div v-if="!isMultiDay">
          <label class="block text-xs font-semibold text-slate-600 mb-1.5">Fecha</label>
          <CustomDatePicker v-model="startDate" :holidays="holidays" :allow-non-working="true" />
        </div>

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">Fecha Inicio</label>
            <CustomDatePicker v-model="startDate" :holidays="holidays" :allow-non-working="true" />
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">Fecha Fin</label>
            <CustomDatePicker v-model="endDate" :min="startDate" :holidays="holidays" :allow-non-working="true" align="right" />
          </div>
        </div>

        <!-- BLOQUE OBLIGATORIO: DÍA(S) DE REPOSICIÓN POR SÁBADO O FERIADO LABORADO -->
        <div
          v-if="requiresReplacement"
          class="p-3.5 rounded-xl bg-amber-50/90 border border-amber-300/80 space-y-3"
        >
          <div class="space-y-1">
            <p class="text-xs font-bold text-amber-900 flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-amber-500 shrink-0"></span>
              Día de reposición obligatorio
            </p>
            <p class="text-[11px] text-amber-800 leading-relaxed">
              Seleccionaste {{ workedSpecialDays.length }} día(s) no laborable(s) (sábado o feriado) por trabajo extraordinario. Debes indicar qué día(s) hábil(es) se tomarán de reposición:
            </p>
          </div>

          <div class="space-y-2.5">
            <div
              v-for="(sp, idx) in workedSpecialDays"
              :key="sp.date"
              class="p-2.5 rounded-lg bg-white/90 border border-amber-200/80 space-y-1.5"
            >
              <div class="flex items-center justify-between text-[11px]">
                <span class="font-bold text-slate-800 tabular-nums">{{ sp.date }}</span>
                <span class="font-semibold text-amber-700">{{ sp.reason }}</span>
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-slate-600 mb-1">
                  Fecha de reposición (día hábil) *
                </label>
                <CustomDatePicker
                  v-model="replacementDates[idx]"
                  :holidays="holidays"
                  :allow-non-working="false"
                />
              </div>
            </div>
          </div>

          <p
            v-if="replacementValidationError"
            class="text-[11px] font-semibold text-red-700 bg-red-50/90 px-2.5 py-1.5 rounded-lg border border-red-200/70"
          >
            {{ replacementValidationError }}
          </p>
        </div>

        <div v-if="!preview && loadingPreview" class="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 text-xs text-slate-500 flex items-center gap-2">
          <span class="w-3.5 h-3.5 rounded-full border-2 border-slate-300 border-t-orange-600 animate-spin shrink-0"></span>
          Verificando cobertura de generalistas...
        </div>

        <div
          v-else-if="preview"
          :class="['transition-opacity duration-150', loadingPreview ? 'opacity-60' : 'opacity-100']"
        >
          <div
            v-if="!preview.available"
            class="p-3.5 rounded-xl bg-red-50/90 border border-red-200/80 text-red-800 text-xs space-y-1.5"
          >
            <p class="font-bold flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-red-500 shrink-0"></span>
              No se puede agendar en estas fechas:
            </p>
            <ul class="list-disc pl-4 space-y-0.5 text-red-700">
              <li v-for="c in preview.conflicts" :key="c.date">
                <strong>{{ c.date }}:</strong> {{ c.reason }}
              </li>
            </ul>
          </div>

          <div
            v-else-if="leaveType === 'VACATION'"
            class="p-3.5 rounded-xl bg-blue-50/80 border border-blue-200/70 text-blue-950 text-xs space-y-1"
          >
            <p class="flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-blue-500 shrink-0"></span>
              Disponible · Cálculo automático: <strong class="tabular-nums">{{ preview.calculated_days }} día(s)</strong>
            </p>
            <p class="text-[11px] text-blue-700/90 pl-3.5">
              {{
                preview.weekends_counted
                  ? 'Incluye +2 días de fin de semana por cada semana con 3+ días hábiles.'
                  : 'Ninguna semana alcanza 3 días hábiles: solo se descuentan días hábiles no feriados.'
              }}
            </p>
          </div>

          <div
            v-else
            class="p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200/70 text-emerald-950 text-xs flex items-center gap-1.5"
          >
            <span class="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
            <span>
              Disponible · <strong>{{ leaveType === 'DAY_OFF' ? 'Home Office' : 'Compensatorio' }}</strong> no descuenta días del saldo.
            </span>
          </div>
        </div>

        <div v-if="leaveType === 'VACATION'">
          <label class="block text-xs font-semibold text-slate-600 mb-1.5">
            Días a descontar del saldo <span class="text-slate-400 font-normal">(editable)</span>
          </label>
          <input
            v-model.number="chargedDays"
            type="number"
            step="0.5"
            min="0.5"
            required
            class="w-full px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-sm font-semibold text-slate-900 tabular-nums outline-none transition-all"
          />
        </div>

        <!-- Checkbox Agregado a Workday -->
        <div class="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80">
          <label for="workdayAddedCheck" class="flex items-center gap-2.5 cursor-pointer select-none">
            <input
              id="workdayAddedCheck"
              v-model="addedToWorkday"
              type="checkbox"
              class="w-4 h-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500/30 accent-orange-600 cursor-pointer"
            />
            <span class="text-xs font-semibold text-slate-700">agregado a workday</span>
          </label>
          <span
            :class="[
              'text-[10px] font-semibold px-2 py-0.5 rounded-md',
              addedToWorkday
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                : 'bg-amber-50 text-amber-700 border border-amber-200/70'
            ]"
          >
            {{ addedToWorkday ? 'Registrado' : 'Pendiente' }}
          </span>
        </div>

        <!-- Campo de comentario / nota opcional -->
        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1.5">Nota opcional</label>
          <input
            v-model="notes"
            type="text"
            maxlength="300"
            placeholder="Ej. Referencia Workday o motivo..."
            class="w-full px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-sm text-slate-800 placeholder:text-slate-400 outline-none transition-all"
          />
        </div>

        <p v-if="error" class="text-xs text-red-700 bg-red-50 p-3 rounded-xl border border-red-200/80">
          {{ error }}
        </p>

        <div class="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
          <button
            v-if="editRequest"
            type="button"
            @click="handleCancelRequest"
            :disabled="saving"
            class="w-full sm:w-auto px-3 py-2.5 sm:py-2 text-xs text-red-600 hover:bg-red-50 rounded-xl font-semibold transition-colors cursor-pointer text-center"
          >
            Eliminar registro
          </button>
          <span v-else class="hidden sm:inline"></span>

          <div class="flex gap-2 w-full sm:w-auto">
            <button
              type="button"
              @click="emit('close')"
              class="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 sm:bg-transparent hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            >
              Cerrar
            </button>
            <button
              type="submit"
              :disabled="saving || loadingPreview || !preview?.available || Boolean(replacementValidationError)"
              class="flex-1 sm:flex-initial px-5 py-2.5 sm:py-2 text-xs font-semibold bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white rounded-xl shadow-xs shadow-orange-600/20 disabled:opacity-40 transition-all active:scale-[0.98] cursor-pointer"
            >
              {{ saving ? 'Guardando...' : editRequest ? 'Guardar Cambios' : 'Confirmar' }}
            </button>
          </div>
        </div>
      </form>
    </div>
  </div>
</template>