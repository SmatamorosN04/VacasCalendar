<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api/client.js';
import ScheduleModal from '../components/ScheduleModal.vue';
import TeamHeatmapMatrix from '../components/TeamHeatmapMatrix.vue';

const props = defineProps({ currentUser: Object });

const isSuperAdmin = computed(() => props.currentUser?.role === 'SUPERADMIN');

const activeSection = ref('analytics'); // 'analytics' | 'users' | 'requests' | 'areas' | 'rules' | 'holidays'
const users = ref([]);
const areas = ref([]);
const holidays = ref([]);
const allRequests = ref([]);
const settings = ref({ monthly_accrual_days: 2.5, count_mode: 'BUSINESS_DAYS', allow_negative_balance: false });

// Filtro global de área ('' = todas para SUPERADMIN; para ADMIN usa su propio area_id)
const selectedAreaFilter = ref('');

const chartYear = ref(new Date().getFullYear());
const currentYear = new Date().getFullYear();
const currentMonthIndex = new Date().getMonth(); // 0..11

const newUser = ref({
  name: '',
  username: '',
  password: '',
  role: 'EMPLOYEE',
  area_id: '',
  is_generalist: false,
  color: '#ea580c',
  initial_balance: 0
});

const newArea = ref({
  name: '',
  code: ''
});

const newHoliday = ref({ date: '', description: '' });
const importYear = ref(new Date().getFullYear());
const manualPeriod = ref(new Date().toISOString().slice(0, 7));

const modalOpen = ref(false);
const editingRequest = ref(null);

const adjustModalOpen = ref(false);
const adjustingUser = ref(null);
const adjustDelta = ref(0);
const adjustReason = ref('');
const adjustingLoading = ref(false);

const leaveTypeMeta = {
  VACATION: { label: 'Vacaciones', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200/70' },
  DAY_OFF: { label: 'Home Office', badge: 'bg-amber-50 text-amber-700 border-amber-200/70' },
  COMPENSATORY: { label: 'Compensatorio', badge: 'bg-sky-50 text-sky-700 border-sky-200/70' }
};

const monthShortLabels = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const effectiveAreaId = computed(() => {
  if (!isSuperAdmin.value) return props.currentUser?.area_id ?? null;
  return selectedAreaFilter.value === '' ? null : Number(selectedAreaFilter.value);
});

const effectiveAreaLabel = computed(() => {
  if (!isSuperAdmin.value) {
    return props.currentUser?.area_name || 'Mi Área';
  }
  if (effectiveAreaId.value === null) return 'Todas las áreas';
  const found = areas.value.find((a) => a.id === effectiveAreaId.value);
  return found ? found.name : 'Área';
});

const filteredUsers = computed(() => {
  if (effectiveAreaId.value === null) return users.value;
  return users.value.filter((u) => u.area_id === effectiveAreaId.value);
});

const filteredRequests = computed(() => {
  if (effectiveAreaId.value === null) return allRequests.value;
  return allRequests.value.filter((r) => r.area_id === effectiveAreaId.value);
});

const activeGeneralistsCount = computed(() =>
  filteredUsers.value.filter((u) => u.is_active && u.is_generalist).length
);

// ==========================================
// DATOS COMPUTADOS PARA GRÁFICOS Y ANALÍTICA
// ==========================================

const activeUsersSortedByBalance = computed(() => {
  return filteredUsers.value
    .filter((u) => u.is_active && u.role !== 'SUPERADMIN')
    .map((u) => ({
      ...u,
      balanceNum: Number(u.current_balance || 0)
    }))
    .sort((a, b) => b.balanceNum - a.balanceNum);
});

const maxBalanceValue = computed(() => {
  const maxVal = Math.max(...activeUsersSortedByBalance.value.map((u) => u.balanceNum), 1);
  return maxVal;
});

const totalAccumulatedDays = computed(() =>
  Number(
    activeUsersSortedByBalance.value
      .reduce((acc, u) => acc + u.balanceNum, 0)
      .toFixed(2)
  )
);

const avgAccumulatedDays = computed(() => {
  const count = activeUsersSortedByBalance.value.length;
  if (!count) return 0;
  return Number((totalAccumulatedDays.value / count).toFixed(1));
});

const availableChartYears = computed(() => {
  const set = new Set([currentYear - 1, currentYear, currentYear + 1]);
  for (const r of filteredRequests.value) {
    if (r.start_date) set.add(Number(r.start_date.slice(0, 4)));
    if (r.end_date) set.add(Number(r.end_date.slice(0, 4)));
  }
  return Array.from(set).sort((a, b) => a - b);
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

const todayIso = computed(() => formatLocal(new Date()));

const holidaySet = computed(() => new Set((holidays.value || []).map((h) => h.date)));

// Gráfico 1: Días acumulados por mes y modalidad
const monthlyChartStats = computed(() => {
  const buckets = Array.from({ length: 12 }, (_, idx) => ({
    monthIndex: idx,
    label: monthShortLabels[idx],
    vacationDays: 0,
    dayOffDays: 0,
    compensatoryDays: 0,
    totalDays: 0,
    isFuture:
      chartYear.value > currentYear ||
      (chartYear.value === currentYear && idx > currentMonthIndex)
  }));

  for (const req of filteredRequests.value) {
    if (!req.start_date || !req.end_date) continue;
    const start = parseLocal(req.start_date);
    const end = parseLocal(req.end_date);

    const workdaysInYearByMonth = new Map();
    let totalWorkdaysInReq = 0;

    const cursor = new Date(start);
    while (cursor <= end) {
      const dow = cursor.getDay();
      const iso = formatLocal(cursor);
      if (dow !== 0 && dow !== 6 && !holidaySet.value.has(iso)) {
        totalWorkdaysInReq++;
        if (cursor.getFullYear() === chartYear.value) {
          const m = cursor.getMonth();
          workdaysInYearByMonth.set(m, (workdaysInYearByMonth.get(m) || 0) + 1);
        }
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    if (workdaysInYearByMonth.size === 0) continue;

    for (const [mIdx, daysInMonth] of workdaysInYearByMonth.entries()) {
      let weight = daysInMonth;
      if (req.leave_type === 'VACATION' && Number(req.charged_days) > 0 && totalWorkdaysInReq > 0) {
        weight = Number(((Number(req.charged_days) * daysInMonth) / totalWorkdaysInReq).toFixed(2));
      }

      if (req.leave_type === 'VACATION') {
        buckets[mIdx].vacationDays = Number((buckets[mIdx].vacationDays + weight).toFixed(2));
      } else if (req.leave_type === 'DAY_OFF') {
        buckets[mIdx].dayOffDays = Number((buckets[mIdx].dayOffDays + weight).toFixed(2));
      } else {
        buckets[mIdx].compensatoryDays = Number((buckets[mIdx].compensatoryDays + weight).toFixed(2));
      }
      buckets[mIdx].totalDays = Number(
        (buckets[mIdx].vacationDays + buckets[mIdx].dayOffDays + buckets[mIdx].compensatoryDays).toFixed(2)
      );
    }
  }

  return buckets;
});

const maxMonthlyTotal = computed(() =>
  Math.max(...monthlyChartStats.value.map((m) => m.totalDays), 1)
);

// Gráfico 2: Cantidad de vacaciones programadas / tomadas por mes
const monthlyScheduledVacationsCount = computed(() => {
  const today = todayIso.value;
  const buckets = Array.from({ length: 12 }, (_, idx) => ({
    monthIndex: idx,
    label: monthShortLabels[idx],
    takenCount: 0,
    upcomingCount: 0,
    totalCount: 0,
    collaborators: []
  }));

  for (const req of filteredRequests.value) {
    if (req.leave_type !== 'VACATION' || !req.start_date || !req.end_date) continue;

    const start = parseLocal(req.start_date);
    const end = parseLocal(req.end_date);
    const touchedMonths = new Set();

    const cursor = new Date(start);
    while (cursor <= end) {
      if (cursor.getFullYear() === chartYear.value) {
        touchedMonths.add(cursor.getMonth());
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    if (touchedMonths.size === 0) continue;

    const isUpcoming = req.end_date >= today;

    for (const mIdx of touchedMonths) {
      buckets[mIdx].totalCount += 1;
      if (isUpcoming) {
        buckets[mIdx].upcomingCount += 1;
      } else {
        buckets[mIdx].takenCount += 1;
      }
      if (req.user_name && !buckets[mIdx].collaborators.includes(req.user_name)) {
        buckets[mIdx].collaborators.push(req.user_name);
      }
    }
  }

  return buckets;
});

const maxScheduledVacationsCount = computed(() =>
  Math.max(...monthlyScheduledVacationsCount.value.map((m) => m.totalCount), 1)
);

const yearlyScheduledVacationsSummary = computed(() => {
  let taken = 0;
  let upcoming = 0;
  for (const m of monthlyScheduledVacationsCount.value) {
    taken += m.takenCount;
    upcoming += m.upcomingCount;
  }
  return {
    taken,
    upcoming,
    total: taken + upcoming
  };
});

const yearlyTypeTotals = computed(() => {
  let vacation = 0;
  let dayOff = 0;
  let compensatory = 0;

  for (const m of monthlyChartStats.value) {
    vacation += m.vacationDays;
    dayOff += m.dayOffDays;
    compensatory += m.compensatoryDays;
  }

  vacation = Number(vacation.toFixed(1));
  dayOff = Number(dayOff.toFixed(1));
  compensatory = Number(compensatory.toFixed(1));
  const total = Number((vacation + dayOff + compensatory).toFixed(1));

  return {
    vacation,
    dayOff,
    compensatory,
    total,
    vacationPct: total ? Math.round((vacation / total) * 100) : 0,
    dayOffPct: total ? Math.round((dayOff / total) * 100) : 0,
    compensatoryPct: total
      ? Math.max(0, 100 - Math.round((vacation / total) * 100) - Math.round((dayOff / total) * 100))
      : 0
  };
});

const donutSegments = computed(() => {
  const circumference = 2 * Math.PI * 40;
  const { vacation, dayOff, compensatory, total } = yearlyTypeTotals.value;
  if (!total) return [];

  const items = [
    { key: 'VACATION', label: 'Vacaciones', value: vacation, color: '#059669' },
    { key: 'DAY_OFF', label: 'Home Office', value: dayOff, color: '#f59e0b' },
    { key: 'COMPENSATORY', label: 'Compensatorio', value: compensatory, color: '#0284c7' }
  ].filter((i) => i.value > 0);

  let accumulatedOffset = 0;
  return items.map((item) => {
    const fraction = item.value / total;
    const dashLength = fraction * circumference;
    const seg = {
      ...item,
      strokeDasharray: `${dashLength} ${circumference - dashLength}`,
      strokeDashoffset: -accumulatedOffset
    };
    accumulatedOffset += dashLength;
    return seg;
  });
});

const generalistCoverageStats = computed(() => {
  const genIds = new Set(filteredUsers.value.filter((u) => u.is_generalist).map((u) => u.id));
  let genRequests = 0;
  let stdRequests = 0;
  let genVacationDays = 0;
  let stdVacationDays = 0;

  for (const r of filteredRequests.value) {
    if (!r.start_date?.startsWith(String(chartYear.value))) continue;
    const isGen = genIds.has(r.user_id);
    const days = r.leave_type === 'VACATION' ? Number(r.charged_days || 0) : 1;
    if (isGen) {
      genRequests++;
      genVacationDays += days;
    } else {
      stdRequests++;
      stdVacationDays += days;
    }
  }

  return {
    genRequests,
    stdRequests,
    genVacationDays: Number(genVacationDays.toFixed(1)),
    stdVacationDays: Number(stdVacationDays.toFixed(1))
  };
});

function countUsersInArea(areaId) {
  return users.value.filter((u) => u.area_id === areaId && u.is_active).length;
}

async function loadAll() {
  const [u, h, s, reqs, ar] = await Promise.all([
    api('/users'),
    api('/settings/holidays'),
    api('/settings'),
    api('/vacations/all'),
    api('/areas')
  ]);
  users.value = u;
  holidays.value = h;
  allRequests.value = reqs;
  areas.value = ar;
  settings.value = {
    monthly_accrual_days: s.monthly_accrual_days,
    count_mode: s.count_mode,
    allow_negative_balance: Boolean(s.allow_negative_balance)
  };

  if (!newUser.value.area_id) {
    if (!isSuperAdmin.value && props.currentUser?.area_id) {
      newUser.value.area_id = props.currentUser.area_id;
    } else if (ar.length > 0) {
      newUser.value.area_id = ar[0].id;
    }
  }
}

async function createUser() {
  try {
    const payload = {
      ...newUser.value,
      area_id:
        newUser.value.role === 'SUPERADMIN' && !newUser.value.area_id
          ? null
          : Number(newUser.value.area_id || props.currentUser?.area_id)
    };
    await api('/users', { method: 'POST', body: payload });
    newUser.value = {
      name: '',
      username: '',
      password: '',
      role: 'EMPLOYEE',
      area_id: isSuperAdmin.value ? (areas.value[0]?.id || '') : (props.currentUser?.area_id || ''),
      is_generalist: false,
      color: '#059669',
      initial_balance: 0
    };
    await loadAll();
  } catch (err) {
    alert(err.message);
  }
}

async function updateUserColor(user, newColor) {
  await api(`/users/${user.id}`, {
    method: 'PATCH',
    body: { color: newColor }
  });
  await loadAll();
}

async function updateUserArea(user, areaIdVal) {
  try {
    await api(`/users/${user.id}`, {
      method: 'PATCH',
      body: { area_id: areaIdVal === '' ? null : Number(areaIdVal) }
    });
    await loadAll();
  } catch (err) {
    alert(err.message);
  }
}

async function updateUserRole(user, newRole) {
  try {
    await api(`/users/${user.id}`, {
      method: 'PATCH',
      body: { role: newRole }
    });
    await loadAll();
  } catch (err) {
    alert(err.message);
  }
}

async function toggleGeneralist(user) {
  try {
    await api(`/users/${user.id}`, {
      method: 'PATCH',
      body: { is_generalist: !user.is_generalist }
    });
    await loadAll();
  } catch (err) {
    alert(err.message);
  }
}

function openAdjustModal(user) {
  adjustingUser.value = user;
  adjustDelta.value = 1;
  adjustReason.value = '';
  adjustModalOpen.value = true;
}

async function submitAdjustBalance() {
  if (!adjustingUser.value) return;
  const delta = Number(adjustDelta.value);
  if (Number.isNaN(delta) || delta === 0) return alert('Ingresa un monto distinto de 0.');

  adjustingLoading.value = true;
  try {
    await api(`/users/${adjustingUser.value.id}/adjust-balance`, {
      method: 'POST',
      body: {
        days_delta: delta,
        description: adjustReason.value.trim() || 'Ajuste manual'
      }
    });
    adjustModalOpen.value = false;
    await loadAll();
  } catch (err) {
    alert(err.message);
  } finally {
    adjustingLoading.value = false;
  }
}

async function toggleUserActive(user) {
  try {
    await api(`/users/${user.id}`, {
      method: 'PATCH',
      body: { is_active: !user.is_active }
    });
    await loadAll();
  } catch (err) {
    alert(err.message);
  }
}

async function createArea() {
  try {
    await api('/areas', {
      method: 'POST',
      body: {
        name: newArea.value.name.trim(),
        code: newArea.value.code.trim().toUpperCase()
      }
    });
    newArea.value = { name: '', code: '' };
    await loadAll();
  } catch (err) {
    alert(err.message);
  }
}

async function toggleAreaActive(area) {
  try {
    await api(`/areas/${area.id}`, {
      method: 'PATCH',
      body: { is_active: !area.is_active }
    });
    await loadAll();
  } catch (err) {
    alert(err.message);
  }
}

async function deleteAnyRequest(req) {
  if (!confirm(`¿Eliminar el registro de ${req.user_name} (${req.start_date} al ${req.end_date}) y devolver sus días al saldo?`)) return;
  try {
    await api(`/vacations/${req.id}/cancel`, { method: 'PATCH' });
    await loadAll();
  } catch (err) {
    alert(err.message);
  }
}

function openEditAnyRequest(req) {
  editingRequest.value = req;
  modalOpen.value = true;
}

async function saveSettings() {
  await api('/settings', { method: 'PUT', body: settings.value });
  alert('Reglas actualizadas.');
}

async function runAccrualNow() {
  if (!confirm(`¿Ejecutar la suma mensual de +${settings.value.monthly_accrual_days} días para el periodo ${manualPeriod.value}?`)) return;
  const res = await api('/settings/run-accrual', {
    method: 'POST',
    body: { period: manualPeriod.value }
  });
  alert(`Periodo ${res.period}: acreditado a ${res.processed} de ${res.total_active_users} usuarios activos.`);
  await loadAll();
}

async function importNicaraguaHolidays() {
  const res = await api('/settings/holidays/import-nicaragua', {
    method: 'POST',
    body: { year: Number(importYear.value) }
  });
  alert(`Se importaron ${res.inserted} feriados nuevos de Nicaragua para ${res.year}.`);
  await loadAll();
}

async function addHoliday() {
  try {
    await api('/settings/holidays', { method: 'POST', body: newHoliday.value });
    newHoliday.value = { date: '', description: '' };
    await loadAll();
  } catch (err) {
    alert(err.message);
  }
}

async function removeHoliday(id) {
  await api(`/settings/holidays/${id}`, { method: 'DELETE' });
  await loadAll();
}

onMounted(loadAll);
</script>

<template>
  <div class="space-y-5 sm:space-y-6">
    <!-- Barra de Sub-navegación Admin (sin desplazamiento horizontal) -->
    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-3 space-y-2.5">
      <!-- Fila 1: Pestañas con wrap automático -->
      <div class="flex flex-wrap items-center gap-1.5">
        <button
          @click="activeSection = 'analytics'"
          :class="[
            'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer',
            activeSection === 'analytics'
              ? 'bg-orange-50 text-orange-700 ring-1 ring-orange-200/70'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          ]"
        >
          Analítica y Gráficos
        </button>

        <button
          @click="activeSection = 'users'"
          :class="[
            'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer',
            activeSection === 'users'
              ? 'bg-orange-50 text-orange-700 ring-1 ring-orange-200/70'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          ]"
        >
          Colaboradores
          <span class="px-1.5 py-0.2 rounded-full text-[10px] bg-white border border-slate-200/80 text-slate-600 tabular-nums">
            {{ filteredUsers.length }}
          </span>
        </button>

        <button
          @click="activeSection = 'requests'"
          :class="[
            'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer',
            activeSection === 'requests'
              ? 'bg-orange-50 text-orange-700 ring-1 ring-orange-200/70'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          ]"
        >
          Ausencias
          <span class="px-1.5 py-0.2 rounded-full text-[10px] bg-white border border-slate-200/80 text-slate-600 tabular-nums">
            {{ filteredRequests.length }}
          </span>
        </button>

        <button
          v-if="isSuperAdmin"
          @click="activeSection = 'areas'"
          :class="[
            'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer',
            activeSection === 'areas'
              ? 'bg-orange-50 text-orange-700 ring-1 ring-orange-200/70'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          ]"
        >
          Áreas
          <span class="px-1.5 py-0.2 rounded-full text-[10px] bg-white border border-slate-200/80 text-slate-600 tabular-nums">
            {{ areas.length }}
          </span>
        </button>

        <button
          @click="activeSection = 'rules'"
          :class="[
            'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer',
            activeSection === 'rules'
              ? 'bg-orange-50 text-orange-700 ring-1 ring-orange-200/70'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          ]"
        >
          Reglas y Cierre Mensual
        </button>

        <button
          @click="activeSection = 'holidays'"
          :class="[
            'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer',
            activeSection === 'holidays'
              ? 'bg-orange-50 text-orange-700 ring-1 ring-orange-200/70'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          ]"
        >
          Feriados NI
          <span class="px-1.5 py-0.2 rounded-full text-[10px] bg-white border border-slate-200/80 text-slate-600 tabular-nums">
            {{ holidays.length }}
          </span>
        </button>
      </div>

      <!-- Fila 2: Contexto de Área y Generalistas activos -->
      <div class="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div v-if="isSuperAdmin" class="flex items-center gap-2">
          <span class="text-[11px] font-semibold text-slate-400">Filtrar por área:</span>
          <select
            v-model="selectedAreaFilter"
            class="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200/90 text-xs font-bold text-slate-800 outline-none focus:border-orange-500 cursor-pointer"
          >
            <option value="">Todas las áreas</option>
            <option v-for="a in areas" :key="a.id" :value="a.id">
              {{ a.name }} ({{ a.code }})
            </option>
          </select>
        </div>
        <div
          v-else
          class="px-2.5 py-1 rounded-xl bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-700"
        >
          Área: {{ effectiveAreaLabel }}
        </div>

        <div class="px-3 py-1 rounded-xl bg-teal-50/80 border border-teal-200/70 text-[11px] font-semibold text-teal-800">
          Generalistas activos: <span class="tabular-nums font-bold">{{ activeGeneralistsCount }}</span>
        </div>
      </div>
    </div>

    <!-- ===================================== -->
    <!-- SECCIÓN 0: ANALÍTICA Y GRÁFICOS       -->
    <!-- ===================================== -->
    <div v-if="activeSection === 'analytics'" class="space-y-5">
      <!-- KPIs Superiores -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5">
          <p class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Pasivo Acumulado ({{ effectiveAreaLabel }})</p>
          <div class="flex items-baseline gap-1.5 mt-1.5">
            <span class="text-2xl font-bold text-slate-900 tabular-nums">{{ totalAccumulatedDays }}</span>
            <span class="text-xs font-semibold text-slate-400">días en equipo</span>
          </div>
          <p class="text-[11px] text-slate-500 mt-1">
            Promedio: <strong class="text-slate-700 tabular-nums">{{ avgAccumulatedDays }}d</strong> por colaborador
          </p>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5">
          <p class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Mayor Saldo Acumulado</p>
          <div class="mt-1.5">
            <p class="text-base font-bold text-slate-900 truncate">
              {{ activeUsersSortedByBalance[0]?.name || '—' }}
            </p>
            <p class="text-xs font-bold text-orange-600 tabular-nums mt-0.5">
              {{ activeUsersSortedByBalance[0]?.balanceNum ?? 0 }} días disponibles
            </p>
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5">
          <p class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Vacaciones {{ chartYear }}</p>
          <div class="flex items-baseline gap-1.5 mt-1.5">
            <span class="text-2xl font-bold text-emerald-600 tabular-nums">{{ yearlyTypeTotals.vacation }}</span>
            <span class="text-xs font-semibold text-slate-400">días tomados/agendados</span>
          </div>
          <p class="text-[11px] text-slate-500 mt-1">
            Representa el <strong class="text-slate-700">{{ yearlyTypeTotals.vacationPct }}%</strong> de ausencias
          </p>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5">
          <p class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Cobertura Generalistas {{ chartYear }}</p>
          <div class="flex items-baseline gap-1.5 mt-1.5">
            <span class="text-2xl font-bold text-teal-700 tabular-nums">{{ generalistCoverageStats.genRequests }}</span>
            <span class="text-xs font-semibold text-slate-400">ausencias gen.</span>
          </div>
          <p class="text-[11px] text-slate-500 mt-1">
            vs <strong class="text-slate-700 tabular-nums">{{ generalistCoverageStats.stdRequests }}</strong> de rol estándar
          </p>
        </div>
      </div>

      <!-- Fila de Gráficos Mensuales -->
      <div class="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <!-- Gráfico 1: Días de Ausencia por Mes -->
        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-6 space-y-5">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
                Días de Ausencia por Mes ({{ chartYear }})
              </h2>
              <p class="text-xs text-slate-400 mt-0.5">
                Suma de días por modalidad
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-2.5">
              <div class="flex items-center gap-2.5 text-[11px] font-semibold text-slate-600">
                <span class="inline-flex items-center gap-1">
                  <span class="w-2 h-2 rounded-xs bg-emerald-500"></span>
                  Vac.
                </span>
                <span class="inline-flex items-center gap-1">
                  <span class="w-2 h-2 rounded-xs bg-amber-400"></span>
                  Home
                </span>
                <span class="inline-flex items-center gap-1">
                  <span class="w-2 h-2 rounded-xs bg-sky-500"></span>
                  Comp.
                </span>
              </div>

              <select
                v-model.number="chartYear"
                class="px-2.5 py-1 bg-slate-50 border border-slate-200/90 rounded-xl text-xs font-bold text-slate-800 tabular-nums outline-none focus:border-orange-500 cursor-pointer"
              >
                <option v-for="yr in availableChartYears" :key="yr" :value="yr">
                  {{ yr }}
                </option>
              </select>
            </div>
          </div>

          <div class="pt-1">
            <div class="grid grid-cols-12 gap-1 sm:gap-2 items-end h-48 px-0.5">
              <div
                v-for="m in monthlyChartStats"
                :key="m.monthIndex"
                class="h-full flex flex-col items-center justify-end group"
              >
                <span class="text-[10px] font-bold text-slate-600 tabular-nums mb-1 opacity-85 group-hover:opacity-100">
                  {{ m.totalDays > 0 ? m.totalDays : '' }}
                </span>

                <div
                  class="w-full max-w-7 rounded-t-lg overflow-hidden flex flex-col-reverse bg-slate-100/80 transition-all duration-300"
                  :style="{ height: m.totalDays > 0 ? `${Math.max(8, (m.totalDays / maxMonthlyTotal) * 82)}%` : '4px' }"
                  :title="`${m.label} ${chartYear}: ${m.vacationDays}d Vacaciones, ${m.dayOffDays}d Home Office, ${m.compensatoryDays}d Compensatorio`"
                >
                  <div
                    v-if="m.vacationDays > 0"
                    class="w-full bg-emerald-500 transition-all duration-300"
                    :class="m.isFuture ? 'opacity-70' : ''"
                    :style="{ height: `${(m.vacationDays / m.totalDays) * 100}%` }"
                  ></div>
                  <div
                    v-if="m.dayOffDays > 0"
                    class="w-full bg-amber-400 transition-all duration-300"
                    :class="m.isFuture ? 'opacity-70' : ''"
                    :style="{ height: `${(m.dayOffDays / m.totalDays) * 100}%` }"
                  ></div>
                  <div
                    v-if="m.compensatoryDays > 0"
                    class="w-full bg-sky-500 transition-all duration-300"
                    :class="m.isFuture ? 'opacity-70' : ''"
                    :style="{ height: `${(m.compensatoryDays / m.totalDays) * 100}%` }"
                  ></div>
                </div>

                <span
                  :class="[
                    'mt-2 text-[10px] sm:text-[11px] font-semibold tabular-nums',
                    chartYear === currentYear && m.monthIndex === currentMonthIndex
                      ? 'text-orange-600 font-bold'
                      : m.isFuture
                        ? 'text-slate-400'
                        : 'text-slate-600'
                  ]"
                >
                  {{ m.label }}
                </span>
              </div>
            </div>

            <div class="flex items-center justify-between text-[11px] text-slate-400 pt-3 mt-3 border-t border-slate-100">
              <span>Incluye días hábiles y fines de semana aplicados.</span>
              <span class="font-semibold text-slate-600 tabular-nums">
                Total: {{ yearlyTypeTotals.total }} días
              </span>
            </div>
          </div>
        </div>

        <!-- Gráfico 2: Cantidad de Vacaciones Programadas por Mes -->
        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-6 space-y-5">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
                Vacaciones Programadas por Mes ({{ chartYear }})
              </h2>
              <p class="text-xs text-slate-400 mt-0.5">
                Cantidad de registros de vacaciones por mes
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-2.5">
              <div class="flex items-center gap-2.5 text-[11px] font-semibold text-slate-600">
                <span class="inline-flex items-center gap-1">
                  <span class="w-2 h-2 rounded-xs bg-slate-700"></span>
                  Tomadas ({{ yearlyScheduledVacationsSummary.taken }})
                </span>
                <span class="inline-flex items-center gap-1">
                  <span class="w-2 h-2 rounded-xs bg-orange-500"></span>
                  Programadas ({{ yearlyScheduledVacationsSummary.upcoming }})
                </span>
              </div>

              <select
                v-model.number="chartYear"
                class="px-2.5 py-1 bg-slate-50 border border-slate-200/90 rounded-xl text-xs font-bold text-slate-800 tabular-nums outline-none focus:border-orange-500 cursor-pointer"
              >
                <option v-for="yr in availableChartYears" :key="yr" :value="yr">
                  {{ yr }}
                </option>
              </select>
            </div>
          </div>

          <div class="pt-1">
            <div class="grid grid-cols-12 gap-1 sm:gap-2 items-end h-48 px-0.5">
              <div
                v-for="m in monthlyScheduledVacationsCount"
                :key="m.monthIndex"
                class="h-full flex flex-col items-center justify-end group"
              >
                <span class="text-[10px] font-bold text-slate-600 tabular-nums mb-1 opacity-85 group-hover:opacity-100">
                  {{ m.totalCount > 0 ? m.totalCount : '' }}
                </span>

                <div
                  class="w-full max-w-7 rounded-t-lg overflow-hidden flex flex-col-reverse bg-slate-100/80 transition-all duration-300"
                  :style="{ height: m.totalCount > 0 ? `${Math.max(8, (m.totalCount / maxScheduledVacationsCount) * 82)}%` : '4px' }"
                  :title="
                    m.totalCount > 0
                      ? `${m.label} ${chartYear}: ${m.totalCount} vacación(es) (${m.takenCount} tomadas, ${m.upcomingCount} programadas) · ${m.collaborators.join(', ')}`
                      : `${m.label} ${chartYear}: Sin vacaciones`
                  "
                >
                  <div
                    v-if="m.takenCount > 0"
                    class="w-full bg-slate-700 transition-all duration-300"
                    :style="{ height: `${(m.takenCount / m.totalCount) * 100}%` }"
                  ></div>
                  <div
                    v-if="m.upcomingCount > 0"
                    class="w-full bg-orange-500 transition-all duration-300"
                    :style="{ height: `${(m.upcomingCount / m.totalCount) * 100}%` }"
                  ></div>
                </div>

                <span
                  :class="[
                    'mt-2 text-[10px] sm:text-[11px] font-semibold tabular-nums',
                    chartYear === currentYear && m.monthIndex === currentMonthIndex
                      ? 'text-orange-600 font-bold'
                      : 'text-slate-600'
                  ]"
                >
                  {{ m.label }}
                </span>
              </div>
            </div>

            <div class="flex items-center justify-between text-[11px] text-slate-400 pt-3 mt-3 border-t border-slate-100">
              <span>Pasa el cursor sobre cada barra para ver quiénes salen ese mes.</span>
              <span class="font-semibold text-slate-600 tabular-nums">
                Total: {{ yearlyScheduledVacationsSummary.total }} registros
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Fila Inferior: Ranking + Dona -->
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-6 space-y-4">
          <div class="flex items-center justify-between border-b border-slate-100 pb-3.5">
            <div>
              <h3 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
                Ranking de Vacaciones Acumuladas
              </h3>
              <p class="text-xs text-slate-400 mt-0.5">
                Colaboradores activos ordenados por mayor saldo disponible
              </p>
            </div>
            <span class="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-orange-50 text-orange-700 border border-orange-200/70">
              {{ activeUsersSortedByBalance.length }} activos
            </span>
          </div>

          <div v-if="activeUsersSortedByBalance.length === 0" class="py-8 text-center text-xs text-slate-400">
            No hay colaboradores activos registrados en esta vista.
          </div>

          <div v-else class="space-y-3.5">
            <div
              v-for="(u, idx) in activeUsersSortedByBalance"
              :key="u.id"
              class="space-y-1.5"
            >
              <div class="flex items-center justify-between gap-2 text-xs">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="w-4 text-[11px] font-bold text-slate-400 tabular-nums shrink-0">
                    {{ idx + 1 }}.
                  </span>
                  <span
                    class="w-2.5 h-2.5 rounded-full shrink-0"
                    :style="{ backgroundColor: u.color || '#ea580c' }"
                  ></span>
                  <span class="font-semibold text-slate-800 truncate">{{ u.name }}</span>
                  <span
                    v-if="isSuperAdmin && u.area_code"
                    class="text-[10px] bg-slate-100 text-slate-600 border border-slate-200/80 px-1.5 py-0.2 rounded font-bold shrink-0"
                  >
                    {{ u.area_code }}
                  </span>
                  <span
                    v-if="u.is_generalist"
                    class="text-[10px] bg-teal-50 text-teal-700 border border-teal-200/70 px-1.5 py-0.2 rounded-full font-semibold shrink-0"
                  >
                    Gen
                  </span>
                </div>

                <div class="flex items-center gap-2 shrink-0">
                  <span
                    v-if="u.balanceNum >= 15"
                    class="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200/70"
                  >
                    Acumulación alta
                  </span>
                  <span class="font-bold text-slate-900 tabular-nums">
                    {{ u.balanceNum }} días
                  </span>
                </div>
              </div>

              <div class="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  class="h-full rounded-full transition-all duration-500"
                  :style="{
                    width: u.balanceNum > 0 ? `${Math.max(4, (u.balanceNum / maxBalanceValue) * 100)}%` : '0%',
                    backgroundColor: u.color || '#ea580c'
                  }"
                ></div>
              </div>
            </div>
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-6 flex flex-col justify-between space-y-5">
          <div class="border-b border-slate-100 pb-3.5">
            <h3 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
              Mix de Ausencias ({{ chartYear }})
            </h3>
            <p class="text-xs text-slate-400 mt-0.5">
              Proporción de días por modalidad
            </p>
          </div>

          <div class="flex flex-col items-center justify-center py-2">
            <div class="relative w-40 h-40">
              <svg viewBox="0 0 100 100" class="w-full h-full -rotate-90">
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  fill="transparent"
                  stroke="#f1f5f9"
                  stroke-width="14"
                />
                <circle
                  v-for="seg in donutSegments"
                  :key="seg.key"
                  cx="50"
                  cy="50"
                  r="40"
                  fill="transparent"
                  :stroke="seg.color"
                  stroke-width="14"
                  :stroke-dasharray="seg.strokeDasharray"
                  :stroke-dashoffset="seg.strokeDashoffset"
                  class="transition-all duration-500"
                />
              </svg>
              <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span class="text-xl font-bold text-slate-900 tabular-nums leading-none">
                  {{ yearlyTypeTotals.total }}
                </span>
                <span class="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mt-1">
                  días totales
                </span>
              </div>
            </div>
          </div>

          <div class="space-y-2.5 pt-2 border-t border-slate-100 text-xs">
            <div class="flex items-center justify-between">
              <span class="inline-flex items-center gap-2 font-medium text-slate-700">
                <span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
                Vacaciones
              </span>
              <span class="font-bold text-slate-900 tabular-nums">
                {{ yearlyTypeTotals.vacation }}d ({{ yearlyTypeTotals.vacationPct }}%)
              </span>
            </div>

            <div class="flex items-center justify-between">
              <span class="inline-flex items-center gap-2 font-medium text-slate-700">
                <span class="w-2.5 h-2.5 rounded-full bg-amber-400"></span>
                Home Office
              </span>
              <span class="font-bold text-slate-900 tabular-nums">
                {{ yearlyTypeTotals.dayOff }}d ({{ yearlyTypeTotals.dayOffPct }}%)
              </span>
            </div>

            <div class="flex items-center justify-between">
              <span class="inline-flex items-center gap-2 font-medium text-slate-700">
                <span class="w-2.5 h-2.5 rounded-full bg-sky-500"></span>
                Compensatorio
              </span>
              <span class="font-bold text-slate-900 tabular-nums">
                {{ yearlyTypeTotals.compensatory }}d ({{ yearlyTypeTotals.compensatoryPct }}%)
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Mapa de Calor Anual por Colaborador -->
      <TeamHeatmapMatrix :users="filteredUsers" :requests="filteredRequests" />
    </div>

    <!-- ===================================== -->
    <!-- SECCIÓN 1: COLABORADORES              -->
    <!-- ===================================== -->
    <div v-if="activeSection === 'users'" class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
      <div class="px-4 sm:px-6 py-4 border-b border-slate-100">
        <h2 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
          Gestión de Colaboradores y Generalistas
        </h2>
        <p class="text-xs text-slate-400 mt-0.5">
          Configura accesos, área asignada, colores en calendario, saldos y cobertura de generalistas
        </p>
      </div>

      <!-- Formulario Nuevo Colaborador -->
      <form @submit.prevent="createUser" class="p-4 sm:p-6 bg-slate-50/60 border-b border-slate-100 space-y-3.5">
        <p class="text-xs font-bold text-slate-700">Registrar nuevo colaborador</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end">
          <div class="sm:col-span-2">
            <label class="block text-[11px] font-semibold text-slate-500 mb-1">Nombre completo</label>
            <input
              v-model="newUser.name"
              placeholder="Ej. Ana López"
              required
              class="w-full px-3 py-2.5 sm:py-2 bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs text-slate-800 outline-none"
            />
          </div>

          <div>
            <label class="block text-[11px] font-semibold text-slate-500 mb-1">Usuario</label>
            <input
              v-model="newUser.username"
              placeholder="ana.lopez"
              required
              class="w-full px-3 py-2.5 sm:py-2 bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs text-slate-800 outline-none"
            />
          </div>

          <div>
            <label class="block text-[11px] font-semibold text-slate-500 mb-1">Contraseña</label>
            <input
              v-model="newUser.password"
              type="password"
              placeholder="••••••••"
              required
              class="w-full px-3 py-2.5 sm:py-2 bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs text-slate-800 outline-none"
            />
          </div>

          <div>
            <label class="block text-[11px] font-semibold text-slate-500 mb-1">Saldo inicial</label>
            <input
              v-model.number="newUser.initial_balance"
              type="number"
              step="0.5"
              class="w-full px-3 py-2.5 sm:py-2 bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs font-semibold text-slate-800 tabular-nums outline-none"
            />
          </div>

          <div>
            <label class="block text-[11px] font-semibold text-slate-500 mb-1">Área</label>
            <select
              v-model="newUser.area_id"
              :disabled="!isSuperAdmin"
              :required="newUser.role !== 'SUPERADMIN'"
              class="w-full px-3 py-2.5 sm:py-2 bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs text-slate-800 outline-none disabled:bg-slate-100 disabled:text-slate-500"
            >
              <option v-if="newUser.role === 'SUPERADMIN'" value="">Global (Sin área fija)</option>
              <option v-for="a in areas.filter((x) => x.is_active)" :key="a.id" :value="a.id">
                {{ a.name }} ({{ a.code }})
              </option>
            </select>
          </div>

          <div>
            <label class="block text-[11px] font-semibold text-slate-500 mb-1">Rol</label>
            <select
              v-model="newUser.role"
              class="w-full px-3 py-2.5 sm:py-2 bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs text-slate-800 outline-none"
            >
              <option value="EMPLOYEE">Colaborador</option>
              <option value="ADMIN">Admin de Área</option>
              <option v-if="isSuperAdmin" value="SUPERADMIN">Superadmin Global</option>
            </select>
          </div>
        </div>

        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div class="flex flex-wrap items-center gap-4">
            <label class="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                v-model="newUser.color"
                type="color"
                class="w-7 h-7 rounded-lg cursor-pointer border border-slate-200 bg-white p-0.5"
              />
              Color en calendario
            </label>

            <label class="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input v-model="newUser.is_generalist" type="checkbox" class="w-4 h-4 rounded text-orange-600 focus:ring-orange-500" />
              Es Generalista del Área
            </label>
          </div>

          <button
            type="submit"
            class="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white text-xs font-semibold px-4 py-2.5 sm:py-2 rounded-xl shadow-xs shadow-orange-600/20 transition-all active:scale-[0.98] cursor-pointer"
          >
            + Crear Colaborador
          </button>
        </div>
      </form>

      <!-- Vista Móvil (< md): Tarjetas de Colaboradores -->
      <div class="md:hidden divide-y divide-slate-100">
        <div
          v-for="u in filteredUsers"
          :key="u.id"
          :class="['p-4 space-y-3', !u.is_active ? 'bg-slate-50/60 opacity-65' : '']"
        >
          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <input
                type="color"
                :value="u.color"
                @change="updateUserColor(u, $event.target.value)"
                title="Cambiar color"
                class="w-8 h-8 rounded-full cursor-pointer border border-slate-200 p-0.5 bg-white shrink-0"
              />
              <div class="min-w-0">
                <p class="font-bold text-xs text-slate-900 truncate">{{ u.name }}</p>
                <p class="text-[11px] text-slate-400 truncate">
                  @{{ u.username }} · {{ u.area_name || 'Global' }} · {{ u.role }}
                </p>
              </div>
            </div>

            <span class="px-2.5 py-1 rounded-lg bg-orange-50 text-orange-700 border border-orange-200/60 text-xs font-bold tabular-nums shrink-0">
              {{ u.current_balance }}d
            </span>
          </div>

          <div class="flex items-center justify-between gap-2 text-xs">
            <button
              @click="toggleGeneralist(u)"
              :class="[
                'px-2.5 py-1 rounded-full text-xs font-semibold transition-colors cursor-pointer border',
                u.is_generalist
                  ? 'bg-teal-50 text-teal-700 border-teal-200/80'
                  : 'bg-slate-100/80 text-slate-500 border-slate-200/70'
              ]"
            >
              {{ u.is_generalist ? 'Generalista' : 'Rol Estándar' }}
            </button>

            <span
              :class="[
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold',
                u.is_active
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                  : 'bg-slate-100 text-slate-500 border border-slate-200/70'
              ]"
            >
              <span class="w-1.5 h-1.5 rounded-full" :class="u.is_active ? 'bg-emerald-500' : 'bg-slate-400'"></span>
              {{ u.is_active ? 'Activo' : 'Inactivo' }}
            </span>
          </div>

          <div class="grid grid-cols-2 gap-2 pt-1">
            <button
              @click="openAdjustModal(u)"
              class="py-2 rounded-xl text-xs font-semibold text-blue-700 bg-blue-50/80 hover:bg-blue-100 transition-colors cursor-pointer"
            >
              Ajustar saldo
            </button>
            <button
              @click="toggleUserActive(u)"
              :class="[
                'py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer',
                u.is_active
                  ? 'text-red-600 bg-red-50/80 hover:bg-red-100'
                  : 'text-emerald-700 bg-emerald-50/80 hover:bg-emerald-100'
              ]"
            >
              {{ u.is_active ? 'Desactivar' : 'Activar' }}
            </button>
          </div>
        </div>
      </div>

      <!-- Vista Escritorio (md+): Tabla de Colaboradores -->
      <div class="hidden md:block overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="text-[11px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50/70 border-b border-slate-200/70">
            <tr>
              <th class="px-6 py-3.5">Colaborador</th>
              <th class="px-4 py-3.5">Área</th>
              <th class="px-4 py-3.5">Rol</th>
              <th class="px-4 py-3.5">Generalista</th>
              <th class="px-4 py-3.5">Saldo Actual</th>
              <th class="px-4 py-3.5">Estado</th>
              <th class="px-6 py-3.5 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr
              v-for="u in filteredUsers"
              :key="u.id"
              :class="['transition-colors', !u.is_active ? 'bg-slate-50/50 opacity-65' : 'hover:bg-slate-50/70']"
            >
              <td class="px-6 py-3.5">
                <div class="flex items-center gap-3">
                  <input
                    type="color"
                    :value="u.color"
                    @change="updateUserColor(u, $event.target.value)"
                    title="Cambiar color"
                    class="w-7 h-7 rounded-full cursor-pointer border border-slate-200 p-0.5 bg-white shrink-0"
                  />
                  <div>
                    <p class="font-semibold text-xs text-slate-900">{{ u.name }}</p>
                    <p class="text-[11px] text-slate-400">@{{ u.username }}</p>
                  </div>
                </div>
              </td>
              <td class="px-4 py-3.5 text-xs">
                <select
                  v-if="isSuperAdmin"
                  :value="u.area_id ?? ''"
                  @change="updateUserArea(u, $event.target.value)"
                  class="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200/90 text-xs font-semibold text-slate-700 outline-none focus:border-orange-500 cursor-pointer"
                >
                  <option v-if="u.role === 'SUPERADMIN'" value="">Global</option>
                  <option v-for="a in areas" :key="a.id" :value="a.id">
                    {{ a.name }}
                  </option>
                </select>
                <span
                  v-else
                  class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold"
                >
                  {{ u.area_name || '—' }}
                </span>
              </td>
              <td class="px-4 py-3.5 text-xs font-medium text-slate-600">
                <select
                  v-if="isSuperAdmin"
                  :value="u.role"
                  @change="updateUserRole(u, $event.target.value)"
                  class="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200/90 text-xs font-semibold text-slate-700 outline-none focus:border-orange-500 cursor-pointer"
                >
                  <option value="EMPLOYEE">Colaborador</option>
                  <option value="ADMIN">Admin</option>
                  <option value="SUPERADMIN">Superadmin</option>
                </select>
                <span v-else>{{ u.role === 'ADMIN' ? 'Admin' : 'Colaborador' }}</span>
              </td>
              <td class="px-4 py-3.5">
                <button
                  @click="toggleGeneralist(u)"
                  :class="[
                    'px-2.5 py-1 rounded-full text-xs font-semibold transition-colors cursor-pointer border',
                    u.is_generalist
                      ? 'bg-teal-50 text-teal-700 border-teal-200/80 hover:bg-teal-100/70'
                      : 'bg-slate-100/80 text-slate-500 border-slate-200/70 hover:bg-slate-200/70'
                  ]"
                >
                  {{ u.is_generalist ? 'Generalista' : 'Estándar' }}
                </button>
              </td>
              <td class="px-4 py-3.5 font-bold text-xs text-slate-900 tabular-nums">
                <span class="px-2.5 py-1 rounded-lg bg-orange-50 text-orange-700 border border-orange-200/60">
                  {{ u.current_balance }} días
                </span>
              </td>
              <td class="px-4 py-3.5">
                <span
                  :class="[
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold',
                    u.is_active
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                      : 'bg-slate-100 text-slate-500 border border-slate-200/70'
                  ]"
                >
                  <span class="w-1.5 h-1.5 rounded-full" :class="u.is_active ? 'bg-emerald-500' : 'bg-slate-400'"></span>
                  {{ u.is_active ? 'Activo' : 'Inactivo' }}
                </span>
              </td>
              <td class="px-6 py-3.5 text-right">
                <div class="inline-flex items-center gap-1.5">
                  <button
                    @click="openAdjustModal(u)"
                    class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-blue-700 bg-blue-50/80 hover:bg-blue-100/80 transition-colors cursor-pointer"
                  >
                    Ajustar saldo
                  </button>
                  <button
                    @click="toggleUserActive(u)"
                    :class="[
                      'px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
                      u.is_active
                        ? 'text-red-600 bg-red-50/80 hover:bg-red-100/80'
                        : 'text-emerald-700 bg-emerald-50/80 hover:bg-emerald-100/80'
                    ]"
                  >
                    {{ u.is_active ? 'Desactivar' : 'Activar' }}
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ===================================== -->
    <!-- SECCIÓN 2: AUSENCIAS                  -->
    <!-- ===================================== -->
    <div v-if="activeSection === 'requests'" class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
      <div class="px-4 sm:px-6 py-4 border-b border-slate-100">
        <h2 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
          Ausencias Agendadas ({{ effectiveAreaLabel }})
        </h2>
        <p class="text-xs text-slate-400 mt-0.5">Edita fechas o cancela cualquier solicitud activa del calendario</p>
      </div>

      <!-- Vista Móvil (< md): Tarjetas -->
      <div class="md:hidden divide-y divide-slate-100">
        <div v-if="filteredRequests.length === 0" class="p-8 text-center text-xs text-slate-400">
          No hay registros agendados actualmente.
        </div>
        <div v-for="r in filteredRequests" :key="r.id" class="p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span class="w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: r.user_color }"></span>
              <span class="font-bold text-xs text-slate-900 truncate">{{ r.user_name }}</span>
              <span
                v-if="isSuperAdmin && r.area_code"
                class="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-bold"
              >
                {{ r.area_code }}
              </span>
            </div>
            <span
              :class="[
                'inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-semibold border shrink-0',
                leaveTypeMeta[r.leave_type]?.badge || 'bg-slate-100 text-slate-700 border-slate-200'
              ]"
            >
              {{ leaveTypeMeta[r.leave_type]?.label || r.leave_type }}
            </span>
          </div>

          <div class="flex items-center justify-between text-xs">
            <span class="font-semibold text-slate-700 tabular-nums">
              {{ r.start_date === r.end_date ? r.start_date : `${r.start_date} → ${r.end_date}` }}
            </span>
            <span class="font-bold text-slate-700 tabular-nums bg-slate-100 px-2 py-0.5 rounded-md">
              {{ r.charged_days }}d
            </span>
          </div>

          <p v-if="r.notes" class="text-xs text-slate-500 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
            {{ r.notes }}
          </p>

          <div class="grid grid-cols-2 gap-2 pt-1">
            <button
              @click="openEditAnyRequest(r)"
              class="py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-orange-50 hover:text-orange-700 transition-colors cursor-pointer"
            >
              Editar
            </button>
            <button
              @click="deleteAnyRequest(r)"
              class="py-2 rounded-xl text-xs font-semibold text-red-600 bg-red-50/80 hover:bg-red-100 transition-colors cursor-pointer"
            >
              Eliminar
            </button>
          </div>
        </div>
      </div>

      <!-- Vista Escritorio (md+): Tabla -->
      <div class="hidden md:block overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="text-[11px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50/70 border-b border-slate-200/70">
            <tr>
              <th class="px-6 py-3.5">Colaborador</th>
              <th v-if="isSuperAdmin" class="px-4 py-3.5">Área</th>
              <th class="px-4 py-3.5">Tipo</th>
              <th class="px-4 py-3.5">Desde</th>
              <th class="px-4 py-3.5">Hasta</th>
              <th class="px-4 py-3.5">Días</th>
              <th class="px-4 py-3.5">Notas</th>
              <th class="px-6 py-3.5 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-if="filteredRequests.length === 0">
              <td :colspan="isSuperAdmin ? 8 : 7" class="px-6 py-10 text-center text-xs text-slate-400">
                No hay registros agendados actualmente.
              </td>
            </tr>
            <tr v-for="r in filteredRequests" :key="r.id" class="hover:bg-slate-50/70 transition-colors">
              <td class="px-6 py-3.5 font-semibold text-xs text-slate-900">
                <div class="flex items-center gap-2.5">
                  <span class="w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: r.user_color }"></span>
                  {{ r.user_name }}
                </div>
              </td>
              <td v-if="isSuperAdmin" class="px-4 py-3.5 text-xs">
                <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                  {{ r.area_name || '—' }}
                </span>
              </td>
              <td class="px-4 py-3.5">
                <span
                  :class="[
                    'inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold border',
                    leaveTypeMeta[r.leave_type]?.badge || 'bg-slate-100 text-slate-700 border-slate-200'
                  ]"
                >
                  {{ leaveTypeMeta[r.leave_type]?.label || r.leave_type }}
                </span>
              </td>
              <td class="px-4 py-3.5 text-xs font-semibold text-slate-800 tabular-nums">{{ r.start_date }}</td>
              <td class="px-4 py-3.5 text-xs font-semibold text-slate-800 tabular-nums">{{ r.end_date }}</td>
              <td class="px-4 py-3.5 text-xs font-bold text-slate-700 tabular-nums">{{ r.charged_days }}d</td>
              <td class="px-4 py-3.5 text-xs text-slate-500 max-w-xs truncate" :title="r.notes || ''">
                {{ r.notes || '—' }}
              </td>
              <td class="px-6 py-3.5 text-right">
                <div class="inline-flex items-center gap-1.5">
                  <button
                    @click="openEditAnyRequest(r)"
                    class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 hover:text-orange-700 bg-slate-100/80 hover:bg-orange-50 transition-colors cursor-pointer"
                  >
                    Editar
                  </button>
                  <button
                    @click="deleteAnyRequest(r)"
                    class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                  >
                    Eliminar
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ===================================== -->
    <!-- SECCIÓN ÁREAS (SOLO SUPERADMIN)       -->
    <!-- ===================================== -->
    <div v-if="activeSection === 'areas' && isSuperAdmin" class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
      <div class="px-4 sm:px-6 py-4 border-b border-slate-100">
        <h2 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
          Gestión de Áreas / Departamentos
        </h2>
        <p class="text-xs text-slate-400 mt-0.5">
          Cada área tiene su propio calendario, regla de generalistas y administradores independientes
        </p>
      </div>

      <form @submit.prevent="createArea" class="p-4 sm:p-6 bg-slate-50/60 border-b border-slate-100 flex flex-col sm:flex-row gap-3 items-end">
        <div class="flex-1 w-full">
          <label class="block text-[11px] font-semibold text-slate-500 mb-1">Nombre del área</label>
          <input
            v-model="newArea.name"
            placeholder="Ej. Contabilidad, Operaciones, Ventas"
            required
            class="w-full px-3 py-2.5 sm:py-2 bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs text-slate-800 outline-none"
          />
        </div>
        <div class="w-full sm:w-44">
          <label class="block text-[11px] font-semibold text-slate-500 mb-1">Código corto</label>
          <input
            v-model="newArea.code"
            placeholder="Ej. CONT"
            maxlength="12"
            required
            class="w-full px-3 py-2.5 sm:py-2 bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs font-bold uppercase text-slate-800 outline-none"
          />
        </div>
        <button
          type="submit"
          class="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white text-xs font-semibold px-4 py-2.5 sm:py-2 rounded-xl shadow-xs shadow-orange-600/20 transition-all active:scale-[0.98] cursor-pointer"
        >
          + Crear Área
        </button>
      </form>

      <div class="divide-y divide-slate-100">
        <div
          v-for="a in areas"
          :key="a.id"
          :class="['px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4', !a.is_active ? 'bg-slate-50/60 opacity-65' : '']"
        >
          <div class="flex items-center gap-3 min-w-0">
            <span class="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold tracking-wider shrink-0">
              {{ a.code }}
            </span>
            <div class="min-w-0">
              <p class="font-bold text-xs sm:text-sm text-slate-900 truncate">{{ a.name }}</p>
              <p class="text-[11px] text-slate-400">
                {{ countUsersInArea(a.id) }} colaborador(es) activo(s)
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <span
              :class="[
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold',
                a.is_active
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                  : 'bg-slate-100 text-slate-500 border border-slate-200/70'
              ]"
            >
              <span class="w-1.5 h-1.5 rounded-full" :class="a.is_active ? 'bg-emerald-500' : 'bg-slate-400'"></span>
              {{ a.is_active ? 'Activa' : 'Inactiva' }}
            </span>

            <button
              @click="toggleAreaActive(a)"
              :class="[
                'px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
                a.is_active
                  ? 'text-red-600 bg-red-50/80 hover:bg-red-100/80'
                  : 'text-emerald-700 bg-emerald-50/80 hover:bg-emerald-100/80'
              ]"
            >
              {{ a.is_active ? 'Desactivar' : 'Activar' }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ===================================== -->
    <!-- SECCIÓN 3: REGLAS Y CIERRE MENSUAL    -->
    <!-- ===================================== -->
    <div v-if="activeSection === 'rules'" class="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
      <div class="lg:col-span-2 bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5">
        <div>
          <h2 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
            Reglas de Acumulación y Conteo
          </h2>
          <p class="text-xs text-slate-400 mt-0.5">Define cómo se calculan y acreditan los días de vacaciones</p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">Días a acreditar cada fin de mes</label>
            <input
              v-model.number="settings.monthly_accrual_days"
              type="number"
              step="0.25"
              class="w-full px-3.5 py-2.5 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-sm font-semibold text-slate-900 tabular-nums outline-none"
            />
          </div>

          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">Modo de cálculo de días</label>
            <select
              v-model="settings.count_mode"
              class="w-full px-3.5 py-2.5 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs font-medium text-slate-800 outline-none"
            >
              <option value="BUSINESS_DAYS">Hábiles (3+ días en misma semana suma finde)</option>
              <option value="CALENDAR_DAYS">Días calendario (todos los días)</option>
            </select>
          </div>
        </div>

        <div class="pt-1">
          <label class="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              v-model="settings.allow_negative_balance"
              type="checkbox"
              class="w-4 h-4 rounded text-orange-600 focus:ring-orange-500"
            />
            Permitir que los colaboradores agenden con saldo negativo
          </label>
        </div>

        <div class="pt-4 border-t border-slate-100 flex justify-end">
          <button
            @click="saveSettings"
            class="w-full sm:w-auto bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white text-xs font-semibold px-5 py-2.5 rounded-xl shadow-xs shadow-orange-600/20 transition-all active:scale-[0.98] cursor-pointer"
          >
            Guardar Configuración
          </button>
        </div>
      </div>

      <!-- Tarjeta Cierre Manual -->
      <div class="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between space-y-5">
        <div class="space-y-2">
          <span class="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
            Proceso Manual
          </span>
          <h3 class="font-bold text-slate-900 text-sm tracking-tight">Ejecutar Cierre de Mes</h3>
          <p class="text-xs text-slate-500 leading-relaxed">
            Acredita manualmente <strong>+{{ settings.monthly_accrual_days }} días</strong> a todos los colaboradores activos para el periodo seleccionado.
          </p>
        </div>

        <div class="space-y-3 pt-2">
          <div>
            <label class="block text-[11px] font-semibold text-slate-500 mb-1">Periodo (Año - Mes)</label>
            <input
              v-model="manualPeriod"
              type="month"
              class="w-full px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 rounded-xl text-xs font-semibold text-slate-800 outline-none"
            />
          </div>
          <button
            @click="runAccrualNow"
            class="w-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-all active:scale-[0.98] cursor-pointer"
          >
            Acreditar Periodo Ahora
          </button>
        </div>
      </div>
    </div>

    <!-- ===================================== -->
    <!-- SECCIÓN 4: FERIADOS NICARAGUA         -->
    <!-- ===================================== -->
    <div v-if="activeSection === 'holidays'" class="bg-white p-4 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h2 class="font-bold text-slate-900 text-sm sm:text-base tracking-tight">
            Feriados Oficiales de Nicaragua
          </h2>
          <p class="text-xs text-slate-400 mt-0.5">
            Los feriados no se descuentan del saldo; si caen domingo se trasladan automáticamente a lunes
          </p>
        </div>

        <div class="flex items-center gap-2 bg-purple-50/70 p-1.5 rounded-xl border border-purple-200/70 self-start sm:self-auto">
          <input
            v-model.number="importYear"
            type="number"
            min="2020"
            max="2040"
            class="w-20 px-2.5 py-1.5 bg-white border border-purple-200 rounded-lg text-xs font-bold text-purple-900 tabular-nums outline-none"
          />
          <button
            @click="importNicaraguaHolidays"
            class="bg-purple-700 hover:bg-purple-800 text-white text-xs font-semibold px-3.5 py-1.5 rounded-lg transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap"
          >
            Importar Feriados NI
          </button>
        </div>
      </div>

      <form @submit.prevent="addHoliday" class="flex flex-col sm:flex-row gap-2.5">
        <input
          v-model="newHoliday.date"
          type="date"
          required
          class="w-full sm:w-auto px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-purple-500 rounded-xl text-xs font-semibold text-slate-800 tabular-nums outline-none"
        />
        <input
          v-model="newHoliday.description"
          placeholder="Nombre del feriado o asueto adicional..."
          required
          class="flex-1 px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-purple-500 rounded-xl text-xs text-slate-800 outline-none"
        />
        <button
          type="submit"
          class="w-full sm:w-auto bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold px-4 py-2.5 sm:py-2 rounded-xl transition-all active:scale-[0.98] cursor-pointer"
        >
          + Agregar Feriado
        </button>
      </form>

      <div v-if="holidays.length === 0" class="py-8 text-center text-xs text-slate-400">
        No hay feriados registrados aún. Usa el botón superior para importar los feriados de Nicaragua.
      </div>

      <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
        <div
          v-for="h in holidays"
          :key="h.id"
          class="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-purple-50/50 border border-purple-200/70 text-xs"
        >
          <div class="truncate">
            <span class="font-bold text-purple-900 tabular-nums mr-2">{{ h.date }}</span>
            <span class="text-purple-800 font-medium">{{ h.description }}</span>
          </div>
          <button
            @click="removeHoliday(h.id)"
            title="Eliminar feriado"
            class="w-6 h-6 rounded-lg flex items-center justify-center text-purple-400 hover:text-red-600 hover:bg-white transition-colors shrink-0 cursor-pointer"
          >
            &times;
          </button>
        </div>
      </div>
    </div>

    <!-- Modal de Edición de Ausencias -->
    <ScheduleModal
      v-if="currentUser"
      :open="modalOpen"
      :edit-request="editingRequest"
      :current-user="currentUser"
      :users-list="filteredUsers"
      :holidays="holidays"
      @close="modalOpen = false"
      @saved="loadAll"
    />

    <!-- Mini-Modal de Ajuste de Saldo -->
    <div
      v-if="adjustModalOpen && adjustingUser"
      @click.self="adjustModalOpen = false"
      class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/35 backdrop-blur-xs p-0 sm:px-4"
    >
      <div class="animate-modal bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200/80 max-w-sm w-full p-5 sm:p-6 space-y-4">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto -mb-1 sm:hidden"></div>

        <div class="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 class="text-sm font-bold text-slate-900">Ajustar Saldo</h3>
            <p class="text-xs text-slate-400 mt-0.5">
              {{ adjustingUser.name }} · Actual: <strong class="text-slate-700 tabular-nums">{{ adjustingUser.current_balance }}d</strong>
            </p>
          </div>
          <button
            @click="adjustModalOpen = false"
            class="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            &times;
          </button>
        </div>

        <form @submit.prevent="submitAdjustBalance" class="space-y-4">
          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">Días a sumar o restar</label>
            <div class="flex gap-1.5 mb-2">
              <button
                v-for="preset in [-1, -0.5, 0.5, 1, 2.5]"
                :key="preset"
                type="button"
                @click="adjustDelta = preset"
                :class="[
                  'flex-1 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer tabular-nums',
                  adjustDelta === preset
                    ? 'bg-orange-50 text-orange-700 border-orange-300'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                ]"
              >
                {{ preset > 0 ? `+${preset}` : preset }}
              </button>
            </div>
            <input
              v-model.number="adjustDelta"
              type="number"
              step="0.25"
              required
              class="w-full px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 rounded-xl text-sm font-bold text-slate-900 tabular-nums outline-none"
            />
          </div>

          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">Motivo del ajuste</label>
            <input
              v-model="adjustReason"
              type="text"
              placeholder="Ej. Corrección saldo inicial, bono..."
              class="w-full px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 rounded-xl text-xs text-slate-800 outline-none"
            />
          </div>

          <div class="flex gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              @click="adjustModalOpen = false"
              class="flex-1 sm:flex-initial sm:ml-auto px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-600 bg-slate-100 sm:bg-transparent hover:bg-slate-100 rounded-xl cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              :disabled="adjustingLoading"
              class="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white rounded-xl shadow-xs cursor-pointer"
            >
              {{ adjustingLoading ? 'Aplicando...' : 'Aplicar Ajuste' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>