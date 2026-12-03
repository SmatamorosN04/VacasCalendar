<script setup>
import { ref } from 'vue';
import { api, setToken } from '../api/client.js';

const emit = defineEmits(['authenticated']);

const username = ref('');
const password = ref('');
const showPassword = ref(false);
const loading = ref(false);
const error = ref('');

async function handleLogin() {
  loading.value = true;
  error.value = '';
  try {
    const res = await api('/auth/login', {
      method: 'POST',
      body: {
        username: username.value.trim(),
        password: password.value
      }
    });
    setToken(res.token);
    emit('authenticated', res.user);
  } catch (err) {
    error.value = err.message || 'No se pudo iniciar sesión.';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen flex items-center justify-center bg-[#F8FAFC] relative overflow-hidden px-4">
    <!-- Resplandor ambiental sutil -->
    <div
      class="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-130 h-80 rounded-full bg-orange-500/10 blur-3xl"
      aria-hidden="true"
    ></div>

    <div class="animate-modal relative bg-white/95 backdrop-blur-xs rounded-3xl shadow-xl shadow-slate-900/5 border border-slate-200/80 max-w-sm w-full p-8 space-y-6">
      <!-- Marca y Encabezado -->
      <div class="text-center space-y-3">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-linear-to-br from-orange-500 to-orange-600 flex items-center justify-center text-white shadow-md shadow-orange-600/20">
          <svg class="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.1">
            <path stroke-linecap="round" stroke-linejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        </div>

        <div>
          <h1 class="text-xl font-bold text-slate-900 tracking-tight">
            Vacaciones <span class="text-orange-600">TI</span>
          </h1>
          <p class="text-xs text-slate-500 mt-1">
            Ingresa tus credenciales para gestionar tu calendario
          </p>
        </div>
      </div>

      <!-- Formulario -->
      <form @submit.prevent="handleLogin" class="space-y-4">
        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1.5">Usuario</label>
          <div class="relative">
            <span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate-400">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
              </svg>
            </span>
            <input
              v-model="username"
              type="text"
              required
              autocomplete="username"
              placeholder="tu.usuario"
              class="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all"
            />
          </div>
        </div>

        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1.5">Contraseña</label>
          <div class="relative">
            <span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate-400">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
            </span>
            <input
              v-model="password"
              :type="showPassword ? 'text' : 'password'"
              required
              autocomplete="current-password"
              placeholder="••••••••"
              class="w-full pl-10 pr-2 py-2.5 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all"
            />
            
          </div>
        </div>

        <div
          v-if="error"
          class="flex items-start gap-2 text-xs text-red-700 bg-red-50/90 p-3 rounded-xl border border-red-200/80"
        >
          <span class="w-1.5 h-1.5 rounded-full bg-red-500 mt-1.5 shrink-0"></span>
          <span>{{ error }}</span>
        </div>

        <button
          type="submit"
          :disabled="loading"
          class="w-full py-2.5 bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white text-sm font-semibold rounded-xl shadow-sm shadow-orange-600/20 transition-all active:scale-[0.98] disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
        >
          <span
            v-if="loading"
            class="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin"
          ></span>
          <span>{{ loading ? 'Ingresando...' : 'Ingresar' }}</span>
        </button>
      </form>
    </div>
  </div>
</template>