<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api/client.js';

const props = defineProps({
  user: { type: Object, required: true }
});

const emit = defineEmits(['user-updated']);

const MAX_NAME_LENGTH = 30;
const currentYear = new Date().getFullYear();

const presetColors = [
  '#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777',
  '#0891b2', '#dc2626', '#4f46e5', '#65a30d', '#ea580c',
  '#0d9488', '#9333ea', '#0284c7', '#be123c', '#1e293b'
];

const leaveTypeLabels = {
  VACATION: 'Vacaciones',
  DAY_OFF: 'Home Office',
  COMPENSATORY: 'Compensatorio'
};

const roleLabel = computed(() => {
  if (props.user.role === 'SUPERADMIN') return 'Superadmin Global';
  if (props.user.role === 'ADMIN') return 'Administrador';
  return 'Colaborador';
});

const isProtectedRootAdmin = computed(
  () => (props.user.username || '').trim().toLowerCase() === 'admin'
);

const storageKey = computed(() => `username_changed_user_${props.user.id}`);
const hasChangedUsername = ref(
  Boolean(props.user.username_changed) || localStorage.getItem(`username_changed_user_${props.user.id}`) === 'true'
);

const isUsernameLocked = computed(() => hasChangedUsername.value || isProtectedRootAdmin.value);

const name = ref((props.user.name || '').slice(0, MAX_NAME_LENGTH));
const username = ref(props.user.username || '');
const color = ref(props.user.color || '#ea580c');
const currentPassword = ref('');
const newPassword = ref('');
const confirmPassword = ref('');
const showPasswords = ref(false);

const usersList = ref([]);
const myRequests = ref([]);
const loadingActivity = ref(false);
const workdayVersion = ref(0);
const showAllYearInWorkday = ref(false);

const savingProfile = ref(false);
const savingPassword = ref(false);
const profileMessage = ref({ type: '', text: '' });
const passwordMessage = ref({ type: '', text: '' });

const initials = computed(() => {
  if (!name.value) return 'U';
  return name.value
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((n) => n[0]?.toUpperCase())
    .join('');
});

const activeMyRequests = computed(() =>
  myRequests.value.filter((r) => r && r.status !== 'CANCELLED')
);

const yearlyStats = computed(() => {
  const yearPrefix = `${currentYear}-`;
  const yearReqs = activeMyRequests.value.filter(
    (r) => r.start_date?.startsWith(yearPrefix) || r.end_date?.startsWith(yearPrefix)
  );

  let vacationDays = 0;
  let homeOfficeCount = 0;
  let compensatoryCount = 0;

  for (const r of yearReqs) {
    if (r.leave_type === 'VACATION') {
      vacationDays += Number(r.charged_days || 0);
    } else if (r.leave_type === 'DAY_OFF') {
      homeOfficeCount += 1;
    } else if (r.leave_type === 'COMPENSATORY') {
      compensatoryCount += 1;
    }
  }

  return {
    vacationDays: Number(vacationDays.toFixed(2)),
    homeOfficeCount,
    compensatoryCount
  };
});

function getWorkdayCutoffDate() {
  const key = `workday_feature_cutoff_${props.user.id}`;
  let cutoff = localStorage.getItem(key);
  if (!cutoff) {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    cutoff = `${y}-${m}-${d}`;
    localStorage.setItem(key, cutoff);
  }
  return cutoff;
}

function isRequestInWorkday(req) {
  if (!req) return true;
  if (typeof req.added_to_workday === 'boolean') return req.added_to_workday;

  const saved = localStorage.getItem(`workday_added_req_${req.id}`);
  if (saved === 'true') return true;
  if (saved === 'false') return false;

  const cutoff = getWorkdayCutoffDate();
  if (req.end_date && req.end_date < cutoff) {
    return true;
  }

  return false;
}

const pendingWorkdayList = computed(() => {
  void workdayVersion.value;
  return activeMyRequests.value.filter((r) => !isRequestInWorkday(r));
});

const yearWorkdayHistoryList = computed(() => {
  void workdayVersion.value;
  const yearPrefix = `${currentYear}-`;
  return activeMyRequests.value.filter(
    (r) => r.start_date?.startsWith(yearPrefix) || r.end_date?.startsWith(yearPrefix)
  );
});

function toggleWorkdayStatus(req, checked) {
  if (!req?.id) return;
  localStorage.setItem(`workday_added_req_${req.id}`, checked ? 'true' : 'false');
  workdayVersion.value += 1;
}

function markAllPendingInWorkday() {
  for (const req of pendingWorkdayList.value) {
    if (req?.id != null) {
      localStorage.setItem(`workday_added_req_${req.id}`, 'true');
    }
  }
  workdayVersion.value += 1;
}

function handleNameInput(event) {
  const value = event.target.value || '';
  if (value.length > MAX_NAME_LENGTH) {
    name.value = value.slice(0, MAX_NAME_LENGTH);
  }
}

function isColorTakenByOther(hex) {
  return usersList.value.some(
    (u) => u.id !== props.user.id && u.color?.toLowerCase() === hex.toLowerCase()
  );
}

async function loadProfileContext() {
  loadingActivity.value = true;
  try {
    const [users, mine] = await Promise.all([
      api('/users').catch(() => []),
      api('/vacations/my').catch(() => [])
    ]);
    usersList.value = users || [];
    myRequests.value = (mine || [])
      .slice()
      .sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''));
  } finally {
    loadingActivity.value = false;
  }
}

async function saveGeneralProfile() {
  profileMessage.value = { type: '', text: '' };
  const trimmedName = name.value.trim();

  if (trimmedName.length < 2) {
    profileMessage.value = { type: 'error', text: 'El nombre debe tener al menos 2 caracteres.' };
    return;
  }
  if (trimmedName.length > MAX_NAME_LENGTH) {
    profileMessage.value = {
      type: 'error',
      text: `El nombre completo no puede superar los ${MAX_NAME_LENGTH} caracteres.`
    };
    return;
  }

  const cleanUsername = username.value.trim().toLowerCase();
  const wantsUsernameChange = cleanUsername !== (props.user.username || '').toLowerCase();

  if (wantsUsernameChange) {
    if (isUsernameLocked.value) {
      profileMessage.value = { type: 'error', text: 'Este nombre de usuario no puede modificarse.' };
      return;
    }
    if (!/^[a-z0-9._-]{3,30}$/.test(cleanUsername)) {
      profileMessage.value = {
        type: 'error',
        text: 'El usuario debe tener 3 a 30 caracteres (letras, números, punto, guion o guion bajo).'
      };
      return;
    }
    const taken = usersList.value.some(
      (u) => u.id !== props.user.id && (u.username || '').toLowerCase() === cleanUsername
    );
    if (taken) {
      profileMessage.value = { type: 'error', text: 'Ese nombre de usuario ya está ocupado por otro colaborador.' };
      return;
    }
    const confirmed = confirm(
      `¿Confirmas cambiar tu usuario de acceso a "@${cleanUsername}"? Solo podrás hacerlo esta única vez.`
    );
    if (!confirmed) return;
  }

  savingProfile.value = true;
  try {
    const payload = {
      name: trimmedName,
      color: color.value
    };
    if (wantsUsernameChange) {
      payload.username = cleanUsername;
    }

    const updated = await api('/users/me/profile', {
      method: 'PATCH',
      body: payload
    });

    if (wantsUsernameChange) {
      localStorage.setItem(storageKey.value, 'true');
      hasChangedUsername.value = true;
    }

    username.value = updated.username || cleanUsername;
    emit('user-updated', updated);
    profileMessage.value = {
      type: 'success',
      text: wantsUsernameChange
        ? 'Perfil y usuario de acceso actualizados. El cambio único de usuario ha quedado bloqueado.'
        : 'Perfil actualizado correctamente.'
    };
  } catch (err) {
    profileMessage.value = { type: 'error', text: err.message };
  } finally {
    savingProfile.value = false;
  }
}

async function savePasswordChange() {
  passwordMessage.value = { type: '', text: '' };

  if (!currentPassword.value || !newPassword.value) {
    passwordMessage.value = { type: 'error', text: 'Completa tu contraseña actual y la nueva.' };
    return;
  }
  if (newPassword.value.length < 4) {
    passwordMessage.value = { type: 'error', text: 'La nueva contraseña debe tener al menos 4 caracteres.' };
    return;
  }
  if (newPassword.value !== confirmPassword.value) {
    passwordMessage.value = { type: 'error', text: 'La confirmación de contraseña no coincide.' };
    return;
  }

  savingPassword.value = true;
  try {
    await api('/users/me/profile', {
      method: 'PATCH',
      body: {
        current_password: currentPassword.value,
        new_password: newPassword.value
      }
    });
    currentPassword.value = '';
    newPassword.value = '';
    confirmPassword.value = '';
    passwordMessage.value = { type: 'success', text: 'Contraseña actualizada correctamente.' };
  } catch (err) {
    passwordMessage.value = { type: 'error', text: err.message };
  } finally {
    savingPassword.value = false;
  }
}

onMounted(loadProfileContext);
</script>

<template>
  <div class="max-w-4xl mx-auto space-y-6">
    <!-- Tarjeta de Encabezado de Perfil -->
    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
      <div class="flex items-center gap-4">
        <div
          class="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl flex items-center justify-center text-lg sm:text-xl font-bold text-white shadow-sm transition-colors shrink-0"
          :style="{ backgroundColor: color }"
        >
          {{ initials }}
        </div>
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="text-base sm:text-lg font-bold text-slate-900 tracking-tight">{{ name || user.name }}</h1>
            <span
              class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200/70"
            >
              {{ roleLabel }}
            </span>
            <span
              v-if="user.area_name"
              class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-orange-50 text-orange-700 border border-orange-200/70"
            >
              {{ user.area_name }}
            </span>
            <span
              v-if="user.is_generalist"
              class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-700 border border-teal-200/70"
            >
              Generalista
            </span>
          </div>
          <p class="text-xs text-slate-400 mt-1">@{{ user.username }}</p>
        </div>
      </div>

      <div class="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-orange-50/80 border border-orange-200/70 flex sm:flex-col items-center sm:items-end justify-between">
        <span class="text-[11px] font-medium text-orange-800">Saldo disponible</span>
        <span class="text-base sm:text-lg font-bold text-orange-600 tabular-nums">{{ user.current_balance }} días</span>
      </div>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-5 gap-6">
      <!-- Columna Izquierda: Datos Personales y Color -->
      <form
        @submit.prevent="saveGeneralProfile"
        class="lg:col-span-3 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 sm:p-6 space-y-5"
      >
        <div class="border-b border-slate-100 pb-3.5">
          <h2 class="text-sm sm:text-base font-bold text-slate-900 tracking-tight">Información y Distintivo</h2>
          <p class="text-xs text-slate-400 mt-0.5">Actualiza tu nombre visible, tu usuario de acceso y tu color</p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <div class="flex items-center justify-between mb-1.5">
              <label class="block text-xs font-semibold text-slate-600">Nombre completo</label>
              <span
                :class="[
                  'text-[11px] font-semibold tabular-nums',
                  name.length >= MAX_NAME_LENGTH
                    ? 'text-red-600'
                    : name.length >= MAX_NAME_LENGTH - 4
                      ? 'text-amber-600'
                      : 'text-slate-400'
                ]"
              >
                {{ name.length }}/{{ MAX_NAME_LENGTH }}
              </span>
            </div>
            <input
              v-model="name"
              @input="handleNameInput"
              type="text"
              :maxlength="MAX_NAME_LENGTH"
              required
              class="w-full px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-sm text-slate-900 outline-none transition-all"
            />
            <p class="text-[11px] text-slate-400 mt-1">
              Máximo {{ MAX_NAME_LENGTH }} caracteres para visualización óptima en calendario.
            </p>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1.5">
              <label class="block text-xs font-semibold text-slate-600">Usuario de acceso</label>
              <span
                :class="[
                  'text-[10px] font-semibold px-1.5 py-0.2 rounded-md',
                  isUsernameLocked
                    ? 'bg-slate-100 text-slate-500'
                    : 'bg-amber-50 text-amber-700 border border-amber-200/70'
                ]"
              >
                {{ isProtectedRootAdmin ? 'Usuario reservado' : hasChangedUsername ? 'Cambio usado' : '1 cambio disponible' }}
              </span>
            </div>
            <input
              v-model="username"
              type="text"
              :disabled="isUsernameLocked"
              :class="[
                'w-full px-3.5 py-2.5 sm:py-2 rounded-xl text-sm outline-none transition-all',
                isUsernameLocked
                  ? 'bg-slate-100/80 border border-slate-200/70 text-slate-400 cursor-not-allowed'
                  : 'bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 text-slate-900'
              ]"
            />
            <p class="text-[11px] text-slate-400 mt-1">
              {{
                isProtectedRootAdmin
                  ? 'El usuario principal "admin" está protegido y no puede renombrarse.'
                  : hasChangedUsername
                    ? 'Ya utilizaste el cambio único de nombre de usuario.'
                    : 'Puedes modificar tu usuario de inicio de sesión una única vez.'
              }}
            </p>
          </div>
        </div>

        <!-- Vista previa de barra -->
        <div class="p-3.5 bg-slate-50/90 rounded-xl border border-slate-200/80 flex items-center justify-between gap-3">
          <span class="text-xs font-medium text-slate-500">Vista previa en calendario:</span>
          <div
            class="text-[11px] text-white font-semibold px-3 py-1 rounded-lg shadow-2xs flex items-center gap-2 ring-1 ring-inset ring-black/10 transition-colors"
            :style="{ backgroundColor: color }"
          >
            <span class="truncate max-w-44">{{ name || user.name }}</span>
            <span class="text-[10px] font-bold bg-black/20 px-1.5 py-0.2 rounded-md shrink-0">Vac.</span>
          </div>
        </div>

        <!-- Selector de color -->
        <div class="space-y-2.5">
          <label class="block text-xs font-semibold text-slate-600">Color en el calendario</label>
          <div class="grid grid-cols-5 sm:grid-cols-8 gap-2">
            <button
              v-for="hex in presetColors"
              :key="hex"
              type="button"
              @click="color = hex"
              :style="{ backgroundColor: hex }"
              :title="isColorTakenByOther(hex) ? 'Ya usado por otro compañero' : hex"
              :class="[
                'h-9 rounded-xl transition-all cursor-pointer relative flex items-center justify-center ring-1 ring-inset ring-black/10',
                color.toLowerCase() === hex.toLowerCase()
                  ? 'ring-2 ring-offset-2 ring-slate-900 scale-105 shadow-xs'
                  : 'hover:scale-105 hover:opacity-95'
              ]"
            >
              <svg
                v-if="color.toLowerCase() === hex.toLowerCase()"
                class="w-4 h-4 text-white drop-shadow-2xs"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                stroke-width="2.8"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              <span
                v-else-if="isColorTakenByOther(hex)"
                class="w-1.5 h-1.5 rounded-full bg-white/85 shadow-2xs"
              ></span>
            </button>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span class="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
              <span class="w-1.5 h-1.5 rounded-full bg-slate-400 inline-block"></span>
              Punto = en uso por otro compañero
            </span>
            <label class="inline-flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
              <span>Personalizado:</span>
              <input
                v-model="color"
                type="color"
                class="w-7 h-7 rounded-lg cursor-pointer border border-slate-200 bg-white p-0.5"
              />
            </label>
          </div>
        </div>

        <p
          v-if="profileMessage.text"
          :class="[
            'text-xs p-3 rounded-xl border',
            profileMessage.type === 'success'
              ? 'bg-emerald-50/90 text-emerald-800 border-emerald-200/80'
              : 'bg-red-50/90 text-red-700 border-red-200/80'
          ]"
        >
          {{ profileMessage.text }}
        </p>

        <div class="pt-3 border-t border-slate-100 flex justify-end">
          <button
            type="submit"
            :disabled="savingProfile"
            class="w-full sm:w-auto px-5 py-2.5 sm:py-2 text-xs font-semibold bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white rounded-xl shadow-xs shadow-orange-600/20 disabled:opacity-50 transition-all active:scale-[0.98] cursor-pointer"
          >
            {{ savingProfile ? 'Guardando...' : 'Guardar Cambios' }}
          </button>
        </div>
      </form>

      <!-- Columna Derecha: Seguridad / Contraseña -->
      <form
        @submit.prevent="savePasswordChange"
        class="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 sm:p-6 flex flex-col justify-between space-y-5"
      >
        <div class="space-y-4">
          <div class="border-b border-slate-100 pb-3.5 flex items-center justify-between">
            <div>
              <h2 class="text-sm sm:text-base font-bold text-slate-900 tracking-tight">Seguridad</h2>
              <p class="text-xs text-slate-400 mt-0.5">Actualiza tu contraseña de acceso</p>
            </div>
            <button
              type="button"
              @click="showPasswords = !showPasswords"
              class="text-[11px] font-semibold text-slate-500 hover:text-slate-800 px-2 py-1 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              {{ showPasswords ? 'Ocultar' : 'Mostrar' }}
            </button>
          </div>

          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">Contraseña actual</label>
            <input
              v-model="currentPassword"
              :type="showPasswords ? 'text' : 'password'"
              autocomplete="current-password"
              placeholder="••••••••"
              class="w-full px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-sm text-slate-900 outline-none transition-all"
            />
          </div>

          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">Nueva contraseña</label>
            <input
              v-model="newPassword"
              :type="showPasswords ? 'text' : 'password'"
              autocomplete="new-password"
              placeholder="Mínimo 4 caracteres"
              class="w-full px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-sm text-slate-900 outline-none transition-all"
            />
          </div>

          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">Confirmar nueva contraseña</label>
            <input
              v-model="confirmPassword"
              :type="showPasswords ? 'text' : 'password'"
              autocomplete="new-password"
              placeholder="Repite la nueva contraseña"
              class="w-full px-3.5 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-sm text-slate-900 outline-none transition-all"
            />
          </div>

          <p
            v-if="passwordMessage.text"
            :class="[
              'text-xs p-3 rounded-xl border',
              passwordMessage.type === 'success'
                ? 'bg-emerald-50/90 text-emerald-800 border-emerald-200/80'
                : 'bg-red-50/90 text-red-700 border-red-200/80'
            ]"
          >
            {{ passwordMessage.text }}
          </p>
        </div>

        <div class="pt-3 border-t border-slate-100 flex justify-end">
          <button
            type="submit"
            :disabled="savingPassword"
            class="w-full px-4 py-2.5 sm:py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl transition-all active:scale-[0.98] disabled:opacity-50 cursor-pointer"
          >
            {{ savingPassword ? 'Actualizando...' : 'Actualizar Contraseña' }}
          </button>
        </div>
      </form>
    </div>

    <!-- Resumen Anual y Control de Workday -->
    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 sm:p-6 space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3.5">
        <div>
          <h2 class="text-sm sm:text-base font-bold text-slate-900 tracking-tight">
            Resumen {{ currentYear }} y Estado en Workday
          </h2>
          <p class="text-xs text-slate-400 mt-0.5">
            Consolidado completo de tus ausencias del año y control de registro en Workday
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <span
            :class="[
              'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border',
              pendingWorkdayList.length > 0
                ? 'bg-amber-50 text-amber-800 border-amber-200/80'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200/80'
            ]"
          >
            <span
              :class="[
                'w-1.5 h-1.5 rounded-full',
                pendingWorkdayList.length > 0 ? 'bg-amber-500' : 'bg-emerald-500'
              ]"
            ></span>
            {{
              pendingWorkdayList.length > 0
                ? `${pendingWorkdayList.length} pendiente(s) en Workday`
                : 'Todo sincronizado en Workday'
            }}
          </span>

          <button
            v-if="yearWorkdayHistoryList.length > 0"
            type="button"
            @click="showAllYearInWorkday = !showAllYearInWorkday"
            class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 hover:bg-slate-200/70 text-slate-600 transition-colors cursor-pointer"
          >
            {{ showAllYearInWorkday ? 'Ver solo pendientes' : `Ver histórico ${currentYear} (${yearWorkdayHistoryList.length})` }}
          </button>
        </div>
      </div>

      <!-- Métricas del año -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div class="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200/70 flex items-center justify-between">
          <div>
            <p class="text-[11px] font-semibold text-emerald-800">Vacaciones ({{ currentYear }})</p>
            <p class="text-[11px] text-emerald-700/80 mt-0.5">Días descontados</p>
          </div>
          <span class="text-lg font-bold text-emerald-700 tabular-nums">{{ yearlyStats.vacationDays }}d</span>
        </div>

        <div class="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/70 flex items-center justify-between">
          <div>
            <p class="text-[11px] font-semibold text-amber-800">Home Office ({{ currentYear }})</p>
            <p class="text-[11px] text-amber-700/80 mt-0.5">Registros agendados</p>
          </div>
          <span class="text-lg font-bold text-amber-700 tabular-nums">{{ yearlyStats.homeOfficeCount }}</span>
        </div>

        <div class="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200/70 flex items-center justify-between">
          <div>
            <p class="text-[11px] font-semibold text-sky-800">Compensatorios ({{ currentYear }})</p>
            <p class="text-[11px] text-sky-700/80 mt-0.5">Registros agendados</p>
          </div>
          <span class="text-lg font-bold text-sky-700 tabular-nums">{{ yearlyStats.compensatoryCount }}</span>
        </div>
      </div>

      <!-- Lista de pendientes o histórico completo de Workday -->
      <div v-if="loadingActivity" class="text-xs text-slate-400 flex items-center gap-2 py-2">
        <span class="w-3.5 h-3.5 rounded-full border-2 border-slate-300 border-t-orange-600 animate-spin"></span>
        Cargando actividad del año...
      </div>

      <div
        v-else-if="(showAllYearInWorkday ? yearWorkdayHistoryList : pendingWorkdayList).length > 0"
        class="space-y-2.5"
      >
        <div class="flex items-center justify-between gap-2">
          <p class="text-xs font-semibold text-slate-600">
            {{
              showAllYearInWorkday
                ? `Todos tus registros de ${currentYear} (marca o desmarca su estado en Workday):`
                : 'Solicitudes pendientes de marcar como agregadas a Workday:'
            }}
          </p>

          <button
            v-if="pendingWorkdayList.length > 0"
            type="button"
            @click="markAllPendingInWorkday"
            class="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer shrink-0"
          >
            Marcar todos como agregados
          </button>
        </div>

        <div class="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-slate-50/70 overflow-hidden">
          <div
            v-for="req in (showAllYearInWorkday ? yearWorkdayHistoryList : pendingWorkdayList)"
            :key="req.id"
            class="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
          >
            <div class="min-w-0 flex flex-wrap items-center gap-2">
              <span class="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-white border border-slate-200/80 text-slate-700">
                {{ leaveTypeLabels[req.leave_type] || req.leave_type }}
              </span>
              <span class="text-xs font-bold text-slate-800 tabular-nums">
                {{ req.start_date === req.end_date ? req.start_date : `${req.start_date} → ${req.end_date}` }}
              </span>
              <span
                v-if="req.leave_type === 'VACATION'"
                class="text-[11px] font-bold text-orange-600 tabular-nums"
              >
                ({{ req.charged_days }}d)
              </span>
              <span v-if="req.notes" class="text-xs text-slate-400 truncate max-w-xs">
                · {{ req.notes }}
              </span>
            </div>

            <label class="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200/90 hover:border-emerald-300 text-xs font-semibold text-slate-700 hover:text-emerald-800 transition-colors cursor-pointer shrink-0 select-none self-start sm:self-auto">
              <input
                type="checkbox"
                :checked="isRequestInWorkday(req)"
                @change="toggleWorkdayStatus(req, $event.target.checked)"
                class="w-3.5 h-3.5 rounded border-slate-300 text-emerald-600 accent-emerald-600 cursor-pointer"
              />
              <span>agregado a workday</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>