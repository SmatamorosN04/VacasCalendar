<script setup>
import { ref, watch } from 'vue';
import { api } from '../api/client.js';

const props = defineProps({
  open: Boolean,
  isFirstTime: Boolean,
  currentColor: { type: String, default: '#ea580c' },
  usersList: { type: Array, default: () => [] },
  currentUserId: Number
});

const emit = defineEmits(['close', 'updated']);

const presetColors = [
  '#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777',
  '#0891b2', '#dc2626', '#4f46e5', '#65a30d', '#ea580c',
  '#0d9488', '#9333ea', '#0284c7', '#be123c', '#1e293b'
];

const selectedColor = ref(props.currentColor);
const newPassword = ref('');
const confirmPassword = ref('');
const saving = ref(false);
const error = ref('');

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      selectedColor.value = props.currentColor || '#ea580c';
      newPassword.value = '';
      confirmPassword.value = '';
      error.value = '';
    }
  }
);

function isColorTakenByOther(hex) {
  return props.usersList.some(
    (u) => u.id !== props.currentUserId && u.color?.toLowerCase() === hex.toLowerCase()
  );
}

async function saveSetup() {
  error.value = '';

  if (props.isFirstTime && (newPassword.value || confirmPassword.value)) {
    if (newPassword.value.length < 4) {
      error.value = 'La nueva contraseña debe tener al menos 4 caracteres.';
      return;
    }
    if (newPassword.value !== confirmPassword.value) {
      error.value = 'Las contraseñas no coinciden.';
      return;
    }
  }

  saving.value = true;
  try {
    if (props.isFirstTime && newPassword.value) {
      await api('/users/me/password', {
        method: 'PATCH',
        body: { new_password: newPassword.value }
      });
    }

    const res = await api('/users/me/color', {
      method: 'PATCH',
      body: { color: selectedColor.value }
    });

    emit('updated', res.color);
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
    @click.self="!isFirstTime && emit('close')"
    class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/35 backdrop-blur-xs p-0 sm:px-4"
  >
    <div class="animate-modal bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl shadow-slate-900/15 max-w-md w-full p-5 sm:p-6 border border-slate-200/80 space-y-5 max-h-[92dvh] overflow-y-auto">
      <!-- Handle móvil -->
      <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto -mb-1 sm:hidden"></div>

      <!-- Header -->
      <div class="flex items-start justify-between pb-4 border-b border-slate-100 gap-3">
        <div>
          <h2 class="text-base font-bold text-slate-900 tracking-tight">
            {{ isFirstTime ? '¡Bienvenido! Configura tu perfil' : 'Personalizar mi distintivo' }}
          </h2>
          <p class="text-xs text-slate-400 mt-0.5 leading-relaxed">
            {{
              isFirstTime
                ? 'Elige el color que te identificará en el calendario y, si deseas, define tu propia contraseña.'
                : 'Selecciona el color con el que se mostrarán tus registros en el calendario.'
            }}
          </p>
        </div>
        <button
          v-if="!isFirstTime"
          @click="emit('close')"
          class="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
        >
          <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <!-- Vista previa en calendario -->
      <div class="p-3.5 bg-slate-50/90 rounded-xl border border-slate-200/80 flex items-center justify-between gap-3">
        <span class="text-xs font-medium text-slate-500">Vista previa:</span>
        <div
          class="text-[11px] text-white font-semibold px-3 py-1 rounded-lg shadow-2xs flex items-center gap-2 ring-1 ring-inset ring-black/10 transition-colors"
          :style="{ backgroundColor: selectedColor }"
        >
          <span>Tu Nombre</span>
          <span class="text-[10px] font-bold bg-black/20 px-1.5 py-0.2 rounded-md">Vac.</span>
        </div>
      </div>

      <!-- Cuadrícula de colores -->
      <div class="space-y-2.5">
        <label class="block text-xs font-semibold text-slate-600">Paleta de colores</label>
        <div class="grid grid-cols-5 gap-2.5">
          <button
            v-for="hex in presetColors"
            :key="hex"
            type="button"
            @click="selectedColor = hex"
            :style="{ backgroundColor: hex }"
            :title="isColorTakenByOther(hex) ? 'Ya usado por otro compañero' : hex"
            :class="[
              'h-10 sm:h-9 rounded-xl transition-all cursor-pointer relative flex items-center justify-center ring-1 ring-inset ring-black/10',
              selectedColor.toLowerCase() === hex.toLowerCase()
                ? 'ring-2 ring-offset-2 ring-slate-900 scale-105 shadow-xs'
                : 'hover:scale-105 hover:opacity-95'
            ]"
          >
            <svg
              v-if="selectedColor.toLowerCase() === hex.toLowerCase()"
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
            Punto = en uso por otro
          </span>
          <label class="inline-flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
            <span>Personalizado:</span>
            <input
              v-model="selectedColor"
              type="color"
              class="w-7 h-7 rounded-lg cursor-pointer border border-slate-200 bg-white p-0.5"
            />
          </label>
        </div>
      </div>

      <!-- Cambio de contraseña en primer ingreso -->
      <div v-if="isFirstTime" class="pt-4 border-t border-slate-100 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-1">
          <label class="text-xs font-semibold text-slate-700">Cambiar contraseña <span class="text-slate-400 font-normal">(opcional)</span></label>
          <span class="text-[10px] font-medium px-2 py-0.5 rounded-full bg-orange-50 text-orange-700">Primer ingreso</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            v-model="newPassword"
            type="password"
            autocomplete="new-password"
            placeholder="Nueva contraseña"
            class="w-full px-3 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs text-slate-800 outline-none transition-all"
          />
          <input
            v-model="confirmPassword"
            type="password"
            autocomplete="new-password"
            placeholder="Confirmar contraseña"
            class="w-full px-3 py-2.5 sm:py-2 bg-slate-50/80 focus:bg-white border border-slate-200/90 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-xl text-xs text-slate-800 outline-none transition-all"
          />
        </div>
      </div>

      <p v-if="error" class="text-xs text-red-700 bg-red-50/90 p-3 rounded-xl border border-red-200/80">
        {{ error }}
      </p>

      <!-- Acciones -->
      <div class="flex gap-2 pt-3 border-t border-slate-100">
        <button
          v-if="!isFirstTime"
          type="button"
          @click="emit('close')"
          class="flex-1 sm:flex-initial sm:ml-auto px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 sm:bg-transparent hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
        >
          Cancelar
        </button>
        <button
          type="button"
          @click="saveSetup"
          :disabled="saving"
          :class="[
            'flex-1 sm:flex-initial px-5 py-2.5 sm:py-2 text-xs font-semibold bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white rounded-xl shadow-xs shadow-orange-600/20 disabled:opacity-50 transition-all active:scale-[0.98] cursor-pointer',
            isFirstTime ? 'w-full sm:w-auto sm:ml-auto' : ''
          ]"
        >
          {{ saving ? 'Guardando...' : isFirstTime ? 'Guardar y Continuar' : 'Guardar Color' }}
        </button>
      </div>
    </div>
  </div>
</template>