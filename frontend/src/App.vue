<script setup>
import { ref, computed, onMounted } from 'vue';
import { api, getToken, clearToken } from './api/client.js';
import LoginView from './views/LoginView.vue';
import CalendarView from './views/CalendarView.vue';
import MyHistoryView from './views/MyHistoryView.vue';
import AdminView from './views/AdminView.vue';
import SuperAdminView from './views/SuperAdminView.vue';
import ProfileView from './views/ProfileView.vue';
import WhatsNewModal from './components/WhatsNewModal.vue';
import { APP_VERSION } from './data/changelog.js';

const user = ref(null);
const loading = ref(true);
const activeTab = ref('calendar');
const currentYear = new Date().getFullYear();

const whatsNewOpen = ref(false);
const hasUnseenRelease = ref(false);

const workdayModalOpen = ref(false);
const pendingWorkdayRequests = ref([]);
const loadingWorkdayPending = ref(false);

const leaveTypeLabels = {
  VACATION: 'Vacaciones',
  DAY_OFF: 'Home Office',
  COMPENSATORY: 'Compensatorio'
};

const isSuperAdminUser = computed(() => user.value?.role === 'SUPERADMIN');
const isAdminOrSuperAdmin = computed(
  () => user.value?.role === 'ADMIN' || user.value?.role === 'SUPERADMIN'
);

const headerAreaLabel = computed(() => {
  if (!user.value) return 'TI';
  if (user.value.area_code) return user.value.area_code;
  if (user.value.area_name) return user.value.area_name;
  return isSuperAdminUser.value ? 'Global' : 'Equipo';
});

const userInitials = computed(() => {
  if (!user.value?.name) return 'U';
  return user.value.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((n) => n[0]?.toUpperCase())
    .join('');
});

function getSeenVersionKey(userId) {
  return `vacascalendar_seen_version_${userId}`;
}

function evaluateWhatsNew(loggedUser) {
  if (!loggedUser) return false;
  const seenVersion = localStorage.getItem(getSeenVersionKey(loggedUser.id));
  const unseen = seenVersion !== APP_VERSION;
  hasUnseenRelease.value = unseen;
  if (unseen) {
    whatsNewOpen.value = true;
  }
  return unseen;
}

function closeWhatsNew() {
  whatsNewOpen.value = false;
  if (user.value?.id != null) {
    localStorage.setItem(getSeenVersionKey(user.value.id), APP_VERSION);
  }
  hasUnseenRelease.value = false;

  if (pendingWorkdayRequests.value.length > 0) {
    workdayModalOpen.value = true;
  }
}

function getWorkdayCutoffDate(userId) {
  const key = `workday_feature_cutoff_${userId}`;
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

function isAddedToWorkday(req, userId) {
  if (!req) return true;
  if (typeof req.added_to_workday === 'boolean') return req.added_to_workday;

  const saved = localStorage.getItem(`workday_added_req_${req.id}`);
  if (saved === 'true') return true;
  if (saved === 'false') return false;

  const cutoff = getWorkdayCutoffDate(userId);
  if (req.end_date && req.end_date < cutoff) return true;

  return false;
}

async function checkPendingWorkday(loggedUser, deferIfWhatsNewOpen = false) {
  if (!loggedUser) return;
  loadingWorkdayPending.value = true;
  try {
    const myReqs = await api('/vacations/my');
    const minePending = (myReqs || []).filter(
      (r) => r.status !== 'CANCELLED' && !isAddedToWorkday(r, loggedUser.id)
    );
    pendingWorkdayRequests.value = minePending;
    workdayModalOpen.value = minePending.length > 0 && !deferIfWhatsNewOpen;
  } catch {
    pendingWorkdayRequests.value = [];
    workdayModalOpen.value = false;
  } finally {
    loadingWorkdayPending.value = false;
  }
}

function markAsAddedInWorkday(req) {
  if (!req?.id) return;
  localStorage.setItem(`workday_added_req_${req.id}`, 'true');
  pendingWorkdayRequests.value = pendingWorkdayRequests.value.filter(
    (item) => item.id !== req.id
  );
  if (pendingWorkdayRequests.value.length === 0) {
    workdayModalOpen.value = false;
  }
}

function markAllAsAddedInWorkday() {
  for (const req of pendingWorkdayRequests.value) {
    if (req?.id != null) {
      localStorage.setItem(`workday_added_req_${req.id}`, 'true');
    }
  }
  pendingWorkdayRequests.value = [];
  workdayModalOpen.value = false;
}

async function handleAuthenticated(u) {
  user.value = u;
  const showedWhatsNew = evaluateWhatsNew(u);
  await checkPendingWorkday(u, showedWhatsNew);
}

async function loadSession() {
  if (!getToken()) {
    loading.value = false;
    return;
  }
  try {
    user.value = await api('/auth/me');
    const showedWhatsNew = evaluateWhatsNew(user.value);
    await checkPendingWorkday(user.value, showedWhatsNew);
  } catch {
    clearToken();
    user.value = null;
  } finally {
    loading.value = false;
  }
}

function handleLogout() {
  clearToken();
  user.value = null;
  activeTab.value = 'calendar';
  whatsNewOpen.value = false;
  workdayModalOpen.value = false;
  pendingWorkdayRequests.value = [];
}

onMounted(loadSession);
</script>

<template>
  <div v-if="loading" class="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-3">
    <div class="w-8 h-8 rounded-full border-[2.5px] border-slate-200 border-t-orange-600 animate-spin"></div>
    <p class="text-xs font-medium text-slate-400 tracking-wide">Iniciando entorno...</p>
  </div>

  <LoginView v-else-if="!user" @authenticated="handleAuthenticated" />

  <div v-else class="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
    <header class="bg-transparent backdrop-blur-md border-b border-slate-200/80 sticky top-0 z-30">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-4">
        <div class="flex items-center gap-6">
          <button
            @click="activeTab = 'calendar'"
            class="flex items-center gap-2.5 select-none cursor-pointer"
          >
            <div class="w-8 h-8 rounded-xl bg-linear-to-br from-orange-500 to-orange-600 flex items-center justify-center text-white shadow-sm shadow-orange-600/20">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
            </div>
            <span class="font-bold text-sm sm:text-base text-slate-900 tracking-tight">
              Vacaciones <span class="text-orange-600">{{ headerAreaLabel }}</span>
            </span>
          </button>

          <nav class="hidden md:flex items-center bg-slate-100/90 p-1 rounded-xl border border-slate-200/60">
            <button
              @click="activeTab = 'calendar'"
              :class="[
                'flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer',
                activeTab === 'calendar'
                  ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/70'
                  : 'text-slate-500 hover:text-slate-800'
              ]"
            >
              Calendario
            </button>

            <button
              @click="activeTab = 'history'"
              :class="[
                'flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer',
                activeTab === 'history'
                  ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/70'
                  : 'text-slate-500 hover:text-slate-800'
              ]"
            >
              Mi Saldo e Historial
            </button>

            <button
              @click="activeTab = 'profile'"
              :class="[
                'flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer',
                activeTab === 'profile'
                  ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/70'
                  : 'text-slate-500 hover:text-slate-800'
              ]"
            >
              Mi Perfil
            </button>

            <button
              v-if="isAdminOrSuperAdmin"
              @click="activeTab = 'admin'"
              :class="[
                'flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer',
                activeTab === 'admin'
                  ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/70'
                  : 'text-slate-500 hover:text-slate-800'
              ]"
            >
              Administración
            </button>

            <button
              v-if="isSuperAdminUser"
              @click="activeTab = 'superadmin'"
              :class="[
                'flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer',
                activeTab === 'superadmin'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              ]"
            >
              Superadmin BD
            </button>
          </nav>
        </div>

        <div class="flex items-center gap-2 sm:gap-2.5">
          <!-- Botón de versión / novedades -->
          <button
            type="button"
            @click="whatsNewOpen = true"
            title="Ver novedades de la versión"
            class="relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-white hover:bg-orange-50/70 text-slate-600 hover:text-orange-700 border border-slate-200/80 hover:border-orange-200 transition-colors cursor-pointer tabular-nums"
          >
            <span
              v-if="hasUnseenRelease"
              class="w-1.5 h-1.5 rounded-full bg-orange-500 animate-pulse"
            ></span>
            <span>v{{ APP_VERSION }}</span>
          </button>

          <button
            v-if="pendingWorkdayRequests.length > 0"
            @click="workdayModalOpen = true"
            title="Ausencias pendientes de registrar en Workday"
            class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200/80 hover:bg-amber-100/80 transition-colors cursor-pointer"
          >
            <span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
            <span class="hidden sm:inline">Workday</span>
            <span class="tabular-nums font-bold">{{ pendingWorkdayRequests.length }}</span>
          </button>

          <button
            @click="activeTab = 'profile'"
            title="Editar mi perfil"
            :class="[
              'flex items-center gap-2.5 border px-3 py-1.5 rounded-full transition-colors cursor-pointer',
              activeTab === 'profile'
                ? 'bg-orange-50 border-orange-300'
                : 'bg-slate-50 hover:bg-orange-50/70 border-slate-200/80 hover:border-orange-200'
            ]"
          >
            <span
              class="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold text-white shadow-xs shrink-0"
              :style="{ backgroundColor: user.color || '#ea580c' }"
            >
              {{ userInitials }}
            </span>
            <div class="text-left hidden sm:block">
              <div class="flex items-center gap-1.5">
                <p class="text-xs font-semibold text-slate-800 leading-none">{{ user.name }}</p>
                <span
                  v-if="user.area_code"
                  class="px-1.5 py-0.2 rounded text-[9px] font-bold bg-slate-200/80 text-slate-700"
                >
                  {{ user.area_code }}
                </span>
              </div>
              <p class="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                Saldo: <span class="font-bold text-orange-600">{{ user.current_balance }}d</span>
              </p>
            </div>
            <span class="sm:hidden text-xs font-bold text-orange-600 tabular-nums">
              {{ user.current_balance }}d
            </span>
          </button>

          <button
            @click="handleLogout"
            title="Cerrar sesión"
            class="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-red-600 bg-white hover:bg-red-50/70 border border-slate-200/80 hover:border-red-200 px-3 py-2 rounded-xl transition-all active:scale-[0.98] cursor-pointer"
          >
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            <span class="hidden sm:inline">Salir</span>
          </button>
        </div>
      </div>

      <!-- Navegación móvil -->
      <div class="flex md:hidden border-t border-slate-100 px-4 py-2 gap-1.5 overflow-x-auto bg-white">
        <button
          @click="activeTab = 'calendar'"
          :class="['px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer', activeTab === 'calendar' ? 'bg-orange-50 text-orange-700' : 'text-slate-500']"
        >
          Calendario
        </button>
        <button
          @click="activeTab = 'history'"
          :class="['px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer', activeTab === 'history' ? 'bg-orange-50 text-orange-700' : 'text-slate-500']"
        >
          Mi Saldo e Historial
        </button>
        <button
          @click="activeTab = 'profile'"
          :class="['px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer', activeTab === 'profile' ? 'bg-orange-50 text-orange-700' : 'text-slate-500']"
        >
          Mi Perfil
        </button>
        <button
          v-if="isAdminOrSuperAdmin"
          @click="activeTab = 'admin'"
          :class="['px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer', activeTab === 'admin' ? 'bg-orange-50 text-orange-700' : 'text-slate-500']"
        >
          Administración
        </button>
        <button
          v-if="isSuperAdminUser"
          @click="activeTab = 'superadmin'"
          :class="['px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer', activeTab === 'superadmin' ? 'bg-slate-900 text-white' : 'text-slate-500']"
        >
          Superadmin BD
        </button>
      </div>
    </header>

    <main class="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-8">
      <CalendarView
        v-if="activeTab === 'calendar'"
        :user="user"
        @balance-updated="(bal) => (user.current_balance = bal)"
        @color-updated="(c) => { user.color = c; user.color_confirmed = true; }"
      />
      <MyHistoryView
        v-else-if="activeTab === 'history'"
        @balance-updated="(bal) => (user.current_balance = bal)"
      />
      <ProfileView
        v-else-if="activeTab === 'profile'"
        :user="user"
        @user-updated="(u) => Object.assign(user, u)"
      />
      <AdminView
        v-else-if="activeTab === 'admin' && isAdminOrSuperAdmin"
        :current-user="user"
      />
      <SuperAdminView
        v-else-if="activeTab === 'superadmin' && isSuperAdminUser"
        :current-user="user"
      />
    </main>

    <!-- Modal de Novedades por Despliegue -->
    <WhatsNewModal :open="whatsNewOpen" @close="closeWhatsNew" />

    <!-- Modal de Pendientes de Workday al entrar -->
    <div
      v-if="workdayModalOpen && pendingWorkdayRequests.length > 0"
      @click.self="workdayModalOpen = false"
      class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-xs p-0 sm:px-4"
    >
      <div class="animate-modal bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl shadow-slate-900/20 max-w-lg w-full p-5 sm:p-6 border border-slate-200/80 max-h-[88dvh] flex flex-col">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto mb-3 sm:hidden"></div>

        <div class="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-100">
          <div>
            <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-bold mb-1.5">
              <span class="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
              Pendientes en Workday ({{ pendingWorkdayRequests.length }})
            </div>
            <h2 class="text-base font-bold text-slate-900 tracking-tight">
              Registros sin marcar como agregado a Workday
            </h2>
            <p class="text-xs text-slate-400 mt-0.5">
              Marca el check cuando ya hayas ingresado la solicitud en Workday
            </p>
          </div>

          <button
            @click="workdayModalOpen = false"
            class="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
          >
            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div class="py-3.5 space-y-2.5 overflow-y-auto flex-1">
          <div
            v-for="req in pendingWorkdayRequests"
            :key="req.id"
            class="p-3.5 rounded-xl bg-slate-50/90 border border-slate-200/80 flex items-center justify-between gap-3"
          >
            <div class="min-w-0 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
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
              </div>
              <p v-if="req.notes" class="text-xs text-slate-500 truncate" :title="req.notes">
                Nota: {{ req.notes }}
              </p>
            </div>

            <label class="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200/90 hover:border-emerald-300 text-xs font-semibold text-slate-700 hover:text-emerald-800 transition-colors cursor-pointer shrink-0 select-none">
              <input
                type="checkbox"
                @change="markAsAddedInWorkday(req)"
                class="w-4 h-4 rounded border-slate-300 text-emerald-600 accent-emerald-600 cursor-pointer"
              />
              <span>agregado a workday</span>
            </label>
          </div>
        </div>

        <div class="pt-3.5 border-t border-slate-100 flex flex-col-reverse sm:flex-row items-center justify-between gap-2">
          <button
            type="button"
            @click="markAllAsAddedInWorkday"
            class="w-full sm:w-auto px-3.5 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/70 rounded-xl transition-colors cursor-pointer"
          >
            Marcar todos como agregados
          </button>

          <button
            type="button"
            @click="workdayModalOpen = false"
            class="w-full sm:w-auto px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl transition-colors cursor-pointer"
          >
            Recordármelo después
          </button>
        </div>
      </div>
    </div>

    <footer class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 text-center select-none">
      <p class="text-[11px] text-slate-400/50 tracking-wide">
        &copy; {{ currentYear }} VacasCalendar by Sergio Matamoros 1.6
      </p>
    </footer>
  </div>
</template>