<script setup>
import { ref, computed } from 'vue';
import { APP_VERSION, CHANGELOG_RELEASES } from '../data/changelog.js';

const props = defineProps({
  open: Boolean
});

const emit = defineEmits(['close']);
const showOlder = ref(false);

const latestRelease = computed(() => CHANGELOG_RELEASES[0] || null);
const olderReleases = computed(() => CHANGELOG_RELEASES.slice(1));
</script>

<template>
  <div
    v-if="open && latestRelease"
    @click.self="emit('close')"
    class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-xs p-0 sm:px-4"
  >
    <div class="animate-modal bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl shadow-slate-900/20 max-w-lg w-full p-5 sm:p-6 border border-slate-200/80 max-h-[88dvh] flex flex-col">
      <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto mb-3 sm:hidden"></div>

      <!-- Encabezado -->
      <div class="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-100">
        <div>
          <div class="flex items-center gap-2 mb-1.5">
            <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200/80 text-[11px] font-bold">
              <span class="w-1.5 h-1.5 rounded-full bg-orange-500"></span>
              Novedades · v{{ APP_VERSION }}
            </span>
            <span class="text-[11px] font-medium text-slate-400">
              {{ latestRelease.date }}
            </span>
          </div>
          <h2 class="text-base font-bold text-slate-900 tracking-tight">
            {{ latestRelease.title }}
          </h2>
        </div>

        <button
          @click="emit('close')"
          class="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
        >
          <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <!-- Lista de mejoras -->
      <div class="py-4 space-y-3 overflow-y-auto flex-1">
        <div
          v-for="(item, idx) in latestRelease.highlights"
          :key="idx"
          class="p-3.5 rounded-xl bg-slate-50/90 border border-slate-200/70 space-y-1"
        >
          <div class="flex items-center gap-2">
            <span
              :class="[
                'px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0',
                item.tagClass
              ]"
            >
              {{ item.tag }}
            </span>
            <h3 class="text-xs font-bold text-slate-800">
              {{ item.title }}
            </h3>
          </div>
          <p class="text-xs text-slate-500 leading-relaxed">
            {{ item.description }}
          </p>
        </div>

        <!-- Versiones anteriores colapsables -->
        <div v-if="olderReleases.length > 0" class="pt-1">
          <button
            type="button"
            @click="showOlder = !showOlder"
            class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
          >
            <span>{{ showOlder ? 'Ocultar versiones anteriores' : 'Ver versiones anteriores' }}</span>
            <svg
              :class="['w-3.5 h-3.5 transition-transform', showOlder ? 'rotate-180' : '']"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="2.2"
            >
              <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          <div v-if="showOlder" class="mt-2.5 space-y-2.5">
            <div
              v-for="rel in olderReleases"
              :key="rel.version"
              class="p-3 rounded-xl border border-slate-200/70 bg-white space-y-2"
            >
              <div class="flex items-center justify-between">
                <span class="text-xs font-bold text-slate-700">v{{ rel.version }} · {{ rel.title }}</span>
                <span class="text-[11px] text-slate-400">{{ rel.date }}</span>
              </div>
              <ul class="space-y-1 text-xs text-slate-500 list-disc pl-4">
                <li v-for="(h, i) in rel.highlights" :key="i">
                  <strong class="text-slate-700">{{ h.title }}:</strong> {{ h.description }}
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      <!-- Pie -->
      <div class="pt-3.5 border-t border-slate-100 flex items-center justify-between gap-3">
        <span class="text-[11px] text-slate-400">
          Puedes volver a abrir este resumen desde <strong class="text-slate-600">v{{ APP_VERSION }}</strong> arriba.
        </span>

        <button
          type="button"
          @click="emit('close')"
          class="px-5 py-2 text-xs font-semibold bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white rounded-xl shadow-xs shadow-orange-600/20 transition-all active:scale-[0.98] cursor-pointer shrink-0"
        >
          Entendido
        </button>
      </div>
    </div>
  </div>
</template>