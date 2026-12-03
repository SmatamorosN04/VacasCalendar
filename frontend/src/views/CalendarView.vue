<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { api } from '../api/client.js';
import VacationCalendar from '../components/VacationCalendar.vue';
import ScheduleModal from '../components/ScheduleModal.vue';
import ColorPickerModal from '../components/ColorPickerModal.vue';

const props = defineProps({ user: Object });
const emit = defineEmits(['balance-updated', 'color-updated']);

const isSuperAdmin = computed(() => props.user?.role === 'SUPERADMIN');
const isAdminOrSuperAdmin = computed(
  () => props.user?.role === 'ADMIN' || props.user?.role === 'SUPERADMIN'
);

const now = new Date();
const year = ref(now.getFullYear());
const month = ref(now.getMonth() + 1);
const requests = ref([]);
const allRequests = ref([]);
const holidays = ref([]);
const usersList = ref([]);
const areas = ref([]);
const selectedAreaId = ref('');

const modalOpen = ref(false);
const selectedDate = ref('');
const editingRequest = ref(null);

const colorModalOpen = ref(false);
const isFirstTimeColor = ref(false);

const presenceExpanded = ref(false);
const floatingWidgetRef = ref(null);

const leaveTypeMeta = {
  VACATION: {
    label: 'Vacaciones',
    short: 'Vac.',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
  },
  DAY_OFF: {
    label: 'Home Office',
    short: 'HO',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200/80'
  },
  COMPENSATORY: {
    label: 'Compensatorio',
    short: 'Comp.',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200/80'
  }
};

const monthShortNames = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic'
];

function formatLocalIso(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortDate(iso) {
  if (!iso) return '';
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${monthShortNames[(m || 1) - 1]}`;
}

function getInitial(name) {
  return (name || 'C').trim().charAt(0).toUpperCase();
}

const filteredUsersList = computed(() => {
  if (!isSuperAdmin.value || selectedAreaId.value === '') return usersList.value;
  return usersList.value.filter((u) => u.area_id === Number(selectedAreaId.value));
});

const usersById = computed(() => {
  const map = new Map();
  for (const u of usersList.value) {
    map.set(u.id, u);
  }
  return map;
});

const teamPresence = computed(() => {
  const today = new Date();
  const todayIso = formatLocalIso(today);
  const next7 = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
  const next7Iso = formatLocalIso(next7);

  const monthStartIso = formatLocalIso(new Date(today.getFullYear(), today.getMonth(), 1));
  const monthEndIso = formatLocalIso(new Date(today.getFullYear(), today.getMonth() + 1, 0));

  let source = allRequests.value.length > 0 ? allRequests.value : requests.value;
  if (isSuperAdmin.value && selectedAreaId.value !== '') {
    source = source.filter((r) => r.area_id === Number(selectedAreaId.value));
  }

  const upcomingWeek = [];
  const thisMonth = [];

  for (const req of source) {
    if (!req?.start_date || !req?.end_date || req.status === 'CANCELLED') continue;
    const owner = usersById.value.get(req.user_id);
    const enriched = {
      ...req,
      displayName: owner?.name || req.user_name || 'Colaborador',
      displayColor: owner?.color || req.user_color || '#ea580c',
      isGeneralist: Boolean(owner?.is_generalist)
    };

    if (req.start_date <= next7Iso && req.end_date >= todayIso) {
      upcomingWeek.push(enriched);
    }

    if (req.start_date <= monthEndIso && req.end_date >= monthStartIso) {
      thisMonth.push(enriched);
    }
  }

  upcomingWeek.sort((a, b) => a.start_date.localeCompare(b.start_date));
  thisMonth.sort((a, b) => a.start_date.localeCompare(b.start_date));

  const avatarSource = upcomingWeek.length > 0 ? upcomingWeek : thisMonth;
  const uniqueAvatars = [];
  const seenUsers = new Set();
  for (const item of avatarSource) {
    if (!seenUsers.has(item.user_id)) {
      seenUsers.add(item.user_id);
      uniqueAvatars.push(item);
    }
  }

  return { upcomingWeek, thisMonth, uniqueAvatars };
});

const hasAnyPresence = computed(
  () => teamPresence.value.upcomingWeek.length > 0 || teamPresence.value.thisMonth.length > 0
);

const isCurrentMonth = computed(() => {
  const today = new Date();
  return year.value === today.getFullYear() && month.value === today.getMonth() + 1;
});

function handleOutsideClick(event) {
  if (!presenceExpanded.value) return;
  if (floatingWidgetRef.value && !floatingWidgetRef.value.contains(event.target)) {
    presenceExpanded.value = false;
  }
}

async function loadCalendar() {
  const areaQuery =
    isSuperAdmin.value && selectedAreaId.value !== ''
      ? `&area_id=${Number(selectedAreaId.value)}`
      : '';

  const [calData, usersData, allData, areasData] = await Promise.all([
    api(`/vacations/calendar?year=${year.value}&month=${month.value}${areaQuery}`),
    api('/users'),
    api('/vacations/all').catch(() => []),
    isSuperAdmin.value ? api('/areas').catch(() => []) : Promise.resolve([])
  ]);
  requests.value = calData.requests;
  holidays.value = calData.holidays;
  usersList.value = usersData;
  allRequests.value = allData || [];
  if (isSuperAdmin.value) {
    areas.value = areasData || [];
  }
}

onMounted(async () => {
  document.addEventListener('click', handleOutsideClick);
  await loadCalendar();
  if (props.user && !props.user.color_confirmed) {
    isFirstTimeColor.value = true;
    colorModalOpen.value = true;
  }
});

onUnmounted(() => {
  document.removeEventListener('click', handleOutsideClick);
});

watch([year, month, selectedAreaId], loadCalendar);

function prevMonth() {
  if (month.value === 1) {
    month.value = 12;
    year.value -= 1;
  } else {
    month.value -= 1;
  }
}

function nextMonth() {
  if (month.value === 12) {
    month.value = 1;
    year.value += 1;
  } else {
    month.value += 1;
  }
}

function goToToday() {
  const today = new Date();
  year.value = today.getFullYear();
  month.value = today.getMonth() + 1;
}

function openNewModal(dateStr = '') {
  editingRequest.value = null;
  selectedDate.value = dateStr;
  modalOpen.value = true;
}

function openEditModal(req) {
  editingRequest.value = req;
  selectedDate.value = '';
  modalOpen.value = true;
}

function openManualColorChange() {
  isFirstTimeColor.value = false;
  colorModalOpen.value = true;
}

async function onColorUpdated(newColor) {
  emit('color-updated', newColor);
  await loadCalendar();
}

function onSaved({ userId, newBalance }) {
  if (userId === props.user.id && typeof newBalance === 'number') {
    emit('balance-updated', newBalance);
  }
  loadCalendar();
}
</script>

<template>
  <div class="space-y-5">
    <!-- Barra superior compacta de resumen y acciones -->
    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
      <div class="flex items-center gap-3.5">
        <div class="w-10 h-10 rounded-2xl bg-orange-50 border border-orange-100 flex items-center justify-center text-orange-600 shrink-0">
          <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
          </svg>
        </div>
        <div>
          <div class="flex items-center gap-2">
            <p class="text-xs font-medium text-slate-500">Saldo acumulado disponible</p>
            <span
              v-if="user.area_name"
              class="px-2 py-0.2 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200/70"
            >
              {{ user.area_name }}
            </span>
          </div>
          <div class="flex items-baseline gap-1.5 mt-0.5">
            <span class="text-2xl font-bold text-slate-900 tracking-tight tabular-nums leading-none">
              {{ user.current_balance }}
            </span>
            <span class="text-xs font-semibold text-slate-400 uppercase tracking-wider">días</span>
          </div>
        </div>
      </div>

      <!-- Acciones derechas -->
      <div class="flex flex-wrap items-center gap-2.5 self-stretch sm:self-auto justify-end">
        <select
          v-if="isSuperAdmin && areas.length > 0"
          v-model="selectedAreaId"
          class="px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200/90 text-xs font-bold text-slate-800 outline-none focus:border-orange-500 cursor-pointer"
        >
          <option value="">Todas las áreas</option>
          <option v-for="a in areas" :key="a.id" :value="a.id">
            {{ a.name }} ({{ a.code }})
          </option>
        </select>

        <button
          v-if="!isCurrentMonth"
          @click="goToToday"
          class="px-3.5 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100/80 hover:bg-slate-200/70 transition-all active:scale-[0.98] cursor-pointer"
        >
          Ir a hoy
        </button>

        <button
          @click="openNewModal('')"
          class="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white text-xs sm:text-sm font-semibold px-4.5 py-2.5 rounded-xl shadow-sm shadow-orange-600/20 transition-all active:scale-[0.98] cursor-pointer"
        >
          <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.4">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
          </svg>
          Agendar Ausencia
        </button>
      </div>
    </div>

    <!-- Cuadrícula principal del calendario -->
    <VacationCalendar
      :year="year"
      :month="month"
      :requests="requests"
      :holidays="holidays"
      :users-list="filteredUsersList"
      :current-user-id="user.id"
      :is-admin="isAdminOrSuperAdmin"
      @prev-month="prevMonth"
      @next-month="nextMonth"
      @select-date="openNewModal"
      @edit-request="openEditModal"
    />

    <!-- Widget Flotante Compacto: Próximos 7 días y Este mes -->
    <div
      v-if="hasAnyPresence"
      ref="floatingWidgetRef"
      class="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-40 flex flex-col items-end"
    >
      <!-- Panel desplegable flotante -->
      <div
        v-if="presenceExpanded"
        class="mb-2.5 w-[calc(100vw-2rem)] sm:w-84 max-h-88 flex flex-col rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200/90 shadow-2xl shadow-slate-900/15 overflow-hidden"
      >
        <div class="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <span class="text-xs font-bold text-slate-800 tracking-tight">
            Ausencias del equipo
          </span>
          <button
            type="button"
            @click="presenceExpanded = false"
            class="w-6 h-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
            title="Minimizar"
          >
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.3">
              <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>

        <div class="p-3 space-y-3 overflow-y-auto text-xs">
          <!-- Sección Próximos 7 días -->
          <div v-if="teamPresence.upcomingWeek.length > 0" class="space-y-1.5">
            <div class="flex items-center justify-between px-1">
              <span class="text-[10px] font-bold uppercase tracking-wider text-orange-600 flex items-center gap-1.5">
                <span class="w-1.5 h-1.5 rounded-full bg-orange-500"></span>
                Próximos 7 días
              </span>
              <span class="text-[10px] font-semibold text-slate-400 tabular-nums">
                {{ teamPresence.upcomingWeek.length }}
              </span>
            </div>

            <div class="space-y-1">
              <div
                v-for="item in teamPresence.upcomingWeek"
                :key="`next7-${item.id}`"
                class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50/90 border border-slate-100"
              >
                <div class="flex items-center gap-2 min-w-0">
                  <span
                    class="w-2 h-2 rounded-full shrink-0"
                    :style="{ backgroundColor: item.displayColor }"
                  ></span>
                  <span class="font-semibold text-slate-800 truncate">{{ item.displayName }}</span>
                </div>

                <div class="flex items-center gap-1.5 shrink-0">
                  <span class="text-[10px] font-medium text-slate-500 tabular-nums">
                    {{
                      item.start_date === item.end_date
                        ? formatShortDate(item.start_date)
                        : `${formatShortDate(item.start_date)}–${formatShortDate(item.end_date)}`
                    }}
                  </span>
                  <span
                    :class="[
                      'px-1.5 py-0.5 rounded-md text-[10px] font-semibold border',
                      leaveTypeMeta[item.leave_type]?.badgeClass || 'bg-slate-100 text-slate-600 border-slate-200'
                    ]"
                  >
                    {{ leaveTypeMeta[item.leave_type]?.short || item.leave_type }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- Sección Este mes -->
          <div v-if="teamPresence.thisMonth.length > 0" class="space-y-1.5">
            <div class="flex items-center justify-between px-1">
              <span class="text-[10px] font-bold uppercase tracking-wider text-blue-600 flex items-center gap-1.5">
                <span class="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
                Este mes
              </span>
              <span class="text-[10px] font-semibold text-slate-400 tabular-nums">
                {{ teamPresence.thisMonth.length }}
              </span>
            </div>

            <div class="space-y-1">
              <div
                v-for="item in teamPresence.thisMonth"
                :key="`month-${item.id}`"
                class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50/90 border border-slate-100"
              >
                <div class="flex items-center gap-2 min-w-0">
                  <span
                    class="w-2 h-2 rounded-full shrink-0"
                    :style="{ backgroundColor: item.displayColor }"
                  ></span>
                  <span class="font-semibold text-slate-800 truncate">{{ item.displayName }}</span>
                </div>

                <div class="flex items-center gap-1.5 shrink-0">
                  <span class="text-[10px] font-medium text-slate-500 tabular-nums">
                    {{
                      item.start_date === item.end_date
                        ? formatShortDate(item.start_date)
                        : `${formatShortDate(item.start_date)}–${formatShortDate(item.end_date)}`
                    }}
                  </span>
                  <span
                    :class="[
                      'px-1.5 py-0.5 rounded-md text-[10px] font-semibold border',
                      leaveTypeMeta[item.leave_type]?.badgeClass || 'bg-slate-100 text-slate-600 border-slate-200'
                    ]"
                  >
                    {{ leaveTypeMeta[item.leave_type]?.short || item.leave_type }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Píldora flotante minimizada -->
      <button
        type="button"
        @click="presenceExpanded = !presenceExpanded"
        class="group inline-flex items-center gap-2.5 pl-2.5 pr-3.5 py-2 rounded-full bg-white/95 hover:bg-white backdrop-blur-md border border-slate-200/90 hover:border-orange-300 shadow-lg shadow-slate-900/10 transition-all active:scale-[0.98] cursor-pointer"
      >
        <div class="flex -space-x-1.5">
          <span
            v-for="person in teamPresence.uniqueAvatars.slice(0, 3)"
            :key="`avatar-${person.id}`"
            class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold text-white ring-2 ring-white"
            :style="{ backgroundColor: person.displayColor }"
          >
            {{ getInitial(person.displayName) }}
          </span>
        </div>

        <span class="text-xs font-semibold text-slate-800 tabular-nums whitespace-nowrap">
          <template v-if="teamPresence.upcomingWeek.length > 0">
            {{ teamPresence.upcomingWeek.length }} en próx. 7d
            <span v-if="teamPresence.thisMonth.length > 0" class="text-slate-400 font-medium">
              · {{ teamPresence.thisMonth.length }} este mes
            </span>
          </template>
          <template v-else>
            {{ teamPresence.thisMonth.length }} este mes
          </template>
        </span>

        <svg
          :class="[
            'w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700 transition-transform duration-150',
            presenceExpanded ? 'rotate-180' : ''
          ]"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="2.3"
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="M5 15l7-7 7 7" />
        </svg>
      </button>
    </div>

    <ScheduleModal
      :open="modalOpen"
      :initial-date="selectedDate"
      :edit-request="editingRequest"
      :current-user="user"
      :users-list="filteredUsersList"
      :holidays="holidays"
      @close="modalOpen = false"
      @saved="onSaved"
    />

    <ColorPickerModal
      :open="colorModalOpen"
      :is-first-time="isFirstTimeColor"
      :current-color="user.color"
      :users-list="usersList"
      :current-user-id="user.id"
      @close="colorModalOpen = false"
      @updated="onColorUpdated"
    />
  </div>
</template>