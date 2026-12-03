<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { api, getToken } from '../api/client.js';

const props = defineProps({
  currentUser: { type: Object, required: true }
});

const isAllowed = computed(
  () =>
    props.currentUser?.role === 'SUPERADMIN' ||
    props.currentUser?.username?.trim().toLowerCase() === 'admin'
);

const activeTab = ref('data'); // 'data' | 'schema' | 'sql'
const loadingOverview = ref(false);
const loadingTable = ref(false);

const overview = ref({
  engine: 'SQLite (node:sqlite)',
  sizeBytes: 0,
  journalMode: 'wal',
  foreignKeys: true,
  tables: []
});

const selectedTable = ref('');
const tableDetail = ref({
  table: '',
  createSql: '',
  columns: [],
  foreignKeys: [],
  indexes: [],
  total: 0,
  limit: 50,
  offset: 0,
  rows: []
});

const searchQuery = ref('');
const pageOffset = ref(0);
const pageSize = ref(50);

const editingRowId = ref(null);
const editingRowDraft = ref({});

const newRowModalOpen = ref(false);
const newRowDraft = ref({});

const createTableModalOpen = ref(false);
const newTableName = ref('');
const newTableColumns = ref([
  { name: 'id', type: 'INTEGER', primaryKey: true, autoIncrement: true, notNull: true, unique: false, defaultValue: '' },
  { name: 'created_at', type: 'DATETIME', primaryKey: false, autoIncrement: false, notNull: false, unique: false, defaultValue: 'CURRENT_TIMESTAMP' }
]);

const newColumn = ref({
  name: '',
  type: 'TEXT',
  notNull: false,
  defaultValue: ''
});

const sqlInput = ref("SELECT name, type, sql FROM sqlite_master WHERE type = 'table';");
const sqlRunning = ref(false);
const sqlResult = ref(null);
const sqlError = ref('');

const sqliteTypes = ['INTEGER', 'TEXT', 'REAL', 'BOOLEAN', 'DATE', 'DATETIME', 'NUMERIC', 'BLOB'];

const sqlQuickSnippets = [
  {
    label: 'Listar tablas y DDL',
    sql: "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';"
  },
  {
    label: 'Integridad de BD',
    sql: 'PRAGMA integrity_check;'
  },
  {
    label: 'Usuarios, áreas y saldos',
    sql: 'SELECT u.id, u.name, u.username, u.role, a.name AS area, u.is_generalist, u.current_balance, u.is_active FROM users u LEFT JOIN areas a ON a.id = u.area_id ORDER BY u.id ASC;'
  },
  {
    label: 'Compactar BD (VACUUM)',
    sql: 'VACUUM;'
  }
];

const formattedDbSize = computed(() => {
  const bytes = Number(overview.value.sizeBytes || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
});

const totalPages = computed(() => Math.max(1, Math.ceil((tableDetail.value.total || 0) / pageSize.value)));
const currentPage = computed(() => Math.floor(pageOffset.value / pageSize.value) + 1);

async function loadOverview(preserveSelection = true) {
  if (!isAllowed.value) return;
  loadingOverview.value = true;
  try {
    const data = await api('/superadmin/overview');
    overview.value = data;

    if (!preserveSelection || !selectedTable.value || !data.tables.some((t) => t.name === selectedTable.value)) {
      selectedTable.value = data.tables[0]?.name || '';
    }
    if (selectedTable.value) {
      await loadTableData();
    }
  } catch (err) {
    alert(err.message);
  } finally {
    loadingOverview.value = false;
  }
}

async function loadTableData() {
  if (!isAllowed.value || !selectedTable.value) return;
  loadingTable.value = true;
  editingRowId.value = null;
  try {
    const params = new URLSearchParams({
      limit: String(pageSize.value),
      offset: String(pageOffset.value),
      search: searchQuery.value.trim()
    });
    const detail = await api(`/superadmin/tables/${encodeURIComponent(selectedTable.value)}?${params.toString()}`);
    tableDetail.value = detail;
  } catch (err) {
    alert(err.message);
  } finally {
    loadingTable.value = false;
  }
}

function selectTable(tableName) {
  selectedTable.value = tableName;
  pageOffset.value = 0;
  searchQuery.value = '';
  loadTableData();
}

function startEditRow(row) {
  editingRowId.value = row._rowid_;
  const copy = {};
  for (const col of tableDetail.value.columns) {
    copy[col.name] = row[col.name];
  }
  editingRowDraft.value = copy;
}

function cancelEditRow() {
  editingRowId.value = null;
  editingRowDraft.value = {};
}

async function saveEditedRow(rowid) {
  try {
    await api(`/superadmin/tables/${encodeURIComponent(selectedTable.value)}/rows/${rowid}`, {
      method: 'PATCH',
      body: { data: editingRowDraft.value }
    });
    editingRowId.value = null;
    await Promise.all([loadTableData(), loadOverview(true)]);
  } catch (err) {
    alert(err.message);
  }
}

async function deleteRow(rowid) {
  if (!confirm(`¿Eliminar permanentemente el registro #${rowid} de "${selectedTable.value}"?`)) return;
  try {
    await api(`/superadmin/tables/${encodeURIComponent(selectedTable.value)}/rows/${rowid}`, {
      method: 'DELETE'
    });
    await Promise.all([loadTableData(), loadOverview(true)]);
  } catch (err) {
    alert(err.message);
  }
}

function openNewRowModal() {
  const draft = {};
  for (const col of tableDetail.value.columns) {
    draft[col.name] = col.dflt_value ?? '';
  }
  newRowDraft.value = draft;
  newRowModalOpen.value = true;
}

async function submitNewRow() {
  try {
    await api(`/superadmin/tables/${encodeURIComponent(selectedTable.value)}/rows`, {
      method: 'POST',
      body: { data: newRowDraft.value }
    });
    newRowModalOpen.value = false;
    await Promise.all([loadTableData(), loadOverview(true)]);
  } catch (err) {
    alert(err.message);
  }
}

function addDraftTableColumn() {
  newTableColumns.value.push({
    name: '',
    type: 'TEXT',
    primaryKey: false,
    autoIncrement: false,
    notNull: false,
    unique: false,
    defaultValue: ''
  });
}

function removeDraftTableColumn(index) {
  if (newTableColumns.value.length <= 1) return;
  newTableColumns.value.splice(index, 1);
}

async function submitCreateTable() {
  try {
    const createdName = newTableName.value.trim();
    await api('/superadmin/tables', {
      method: 'POST',
      body: {
        name: createdName,
        columns: newTableColumns.value
      }
    });
    createTableModalOpen.value = false;
    newTableName.value = '';
    newTableColumns.value = [
      { name: 'id', type: 'INTEGER', primaryKey: true, autoIncrement: true, notNull: true, unique: false, defaultValue: '' },
      { name: 'created_at', type: 'DATETIME', primaryKey: false, autoIncrement: false, notNull: false, unique: false, defaultValue: 'CURRENT_TIMESTAMP' }
    ];
    selectedTable.value = createdName;
    await loadOverview(true);
  } catch (err) {
    alert(err.message);
  }
}

async function dropSelectedTable() {
  const target = selectedTable.value;
  if (!target) return;
  const typed = prompt(`ACCIÓN IRREVERSIBLE: Escribe "${target}" para eliminar por completo la tabla y todos sus datos:`);
  if (typed !== target) return;

  try {
    await api(`/superadmin/tables/${encodeURIComponent(target)}`, { method: 'DELETE' });
    selectedTable.value = '';
    await loadOverview(false);
  } catch (err) {
    alert(err.message);
  }
}

async function submitAddColumn() {
  if (!selectedTable.value) return;
  try {
    await api(`/superadmin/tables/${encodeURIComponent(selectedTable.value)}/columns`, {
      method: 'POST',
      body: newColumn.value
    });
    newColumn.value = { name: '', type: 'TEXT', notNull: false, defaultValue: '' };
    await Promise.all([loadTableData(), loadOverview(true)]);
  } catch (err) {
    alert(err.message);
  }
}

async function renameColumnPrompt(colName) {
  const newName = prompt(`Nuevo nombre para la columna "${colName}":`, colName);
  if (!newName || newName.trim() === colName) return;

  try {
    await api(
      `/superadmin/tables/${encodeURIComponent(selectedTable.value)}/columns/${encodeURIComponent(colName)}/rename`,
      {
        method: 'PATCH',
        body: { newName: newName.trim() }
      }
    );
    await Promise.all([loadTableData(), loadOverview(true)]);
  } catch (err) {
    alert(err.message);
  }
}

async function dropColumn(colName) {
  if (!confirm(`¿Eliminar la columna "${colName}" de la tabla "${selectedTable.value}"?`)) return;
  try {
    await api(
      `/superadmin/tables/${encodeURIComponent(selectedTable.value)}/columns/${encodeURIComponent(colName)}`,
      { method: 'DELETE' }
    );
    await Promise.all([loadTableData(), loadOverview(true)]);
  } catch (err) {
    alert(err.message);
  }
}

async function runSqlQuery() {
  sqlError.value = '';
  sqlResult.value = null;
  sqlRunning.value = true;
  try {
    const res = await api('/superadmin/sql', {
      method: 'POST',
      body: { sql: sqlInput.value }
    });
    sqlResult.value = res;
    if (res.type === 'EXEC') {
      await loadOverview(true);
    }
  } catch (err) {
    sqlError.value = err.message;
  } finally {
    sqlRunning.value = false;
  }
}

function downloadSqlResultCsv() {
  if (!sqlResult.value?.rows?.length) return;
  const cols = sqlResult.value.columns;
  const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [
    cols.map(escape).join(','),
    ...sqlResult.value.rows.map((r) => cols.map((c) => escape(r[c])).join(','))
  ].join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sql_query_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

async function downloadSqliteBackup() {
  try {
    const token = getToken?.();
    const res = await fetch('/api/superadmin/backup', {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    if (!res.ok) throw new Error('No se pudo generar el respaldo de SQLite.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vacascalendar_backup_${new Date().toISOString().slice(0, 10)}.sqlite`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    alert(err.message);
  }
}

watch(searchQuery, () => {
  pageOffset.value = 0;
  loadTableData();
});

onMounted(() => {
  if (isAllowed.value) {
    loadOverview(false);
  }
});
</script>

<template>
  <div v-if="!isAllowed" class="bg-white rounded-2xl border border-red-200 p-8 text-center">
    <p class="text-sm font-bold text-red-700">Acceso denegado</p>
    <p class="text-xs text-slate-500 mt-1">Esta vista es exclusiva para el rol Superadmin.</p>
  </div>

  <div v-else class="space-y-5">
    <!-- Encabezado Superadministrador -->
    <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
      <div>
        <div class="flex flex-wrap items-center gap-2">
          <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-900 text-white tracking-wide">
            SUPERADMIN · SQLITE
          </span>
          <span class="text-xs font-semibold text-slate-400 tabular-nums">
            {{ overview.tables.length }} tablas · {{ formattedDbSize }} · WAL: {{ overview.journalMode }}
          </span>
        </div>
        <h1 class="text-base sm:text-lg font-bold text-slate-900 tracking-tight mt-1.5">
          Control Total del Sistema y Base de Datos
        </h1>
        <p class="text-xs text-slate-500 mt-0.5">
          Explora registros, crea o modifica tablas y columnas, ejecuta SQL nativo y descarga respaldos.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          @click="createTableModalOpen = true"
          class="px-3.5 py-2 rounded-xl text-xs font-semibold bg-linear-to-b from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white shadow-xs transition-all cursor-pointer"
        >
          + Nueva Tabla
        </button>

        <button
          type="button"
          @click="downloadSqliteBackup"
          class="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition-all cursor-pointer"
        >
          Descargar .sqlite
        </button>

        <button
          type="button"
          @click="loadOverview(true)"
          class="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200/80 text-slate-700 transition-colors cursor-pointer"
        >
          Recargar
        </button>
      </div>
    </div>

    <!-- Layout Principal: Sidebar de Tablas + Panel de Trabajo -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <!-- Sidebar: Lista de Tablas SQLite -->
      <aside class="lg:col-span-3 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div class="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <span class="text-xs font-bold text-slate-800 uppercase tracking-wider">Tablas en SQLite</span>
          <span class="text-[11px] font-bold text-slate-400 tabular-nums">{{ overview.tables.length }}</span>
        </div>

        <div v-if="loadingOverview" class="p-6 text-center text-xs text-slate-400">
          Leyendo esquema...
        </div>

        <div v-else class="divide-y divide-slate-100 max-h-[65vh] overflow-y-auto">
          <button
            v-for="tbl in overview.tables"
            :key="tbl.name"
            type="button"
            @click="selectTable(tbl.name)"
            :class="[
              'w-full px-4 py-3 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer',
              selectedTable === tbl.name
                ? 'bg-orange-50/90 text-orange-800 font-bold'
                : 'hover:bg-slate-50 text-slate-700 font-medium'
            ]"
          >
            <div class="min-w-0">
              <p class="text-xs truncate">{{ tbl.name }}</p>
              <p class="text-[10px] text-slate-400 font-normal mt-0.5">
                {{ tbl.columnsCount }} cols
              </p>
            </div>
            <span
              :class="[
                'px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums shrink-0',
                selectedTable === tbl.name
                  ? 'bg-orange-600 text-white'
                  : 'bg-slate-100 text-slate-600'
              ]"
            >
              {{ tbl.rowCount }}
            </span>
          </button>
        </div>
      </aside>

      <!-- Área Derecha: Pestañas Datos / Esquema / Consola SQL -->
      <div class="lg:col-span-9 space-y-4">
        <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-2 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1">
            <button
              type="button"
              @click="activeTab = 'data'"
              :class="[
                'px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer',
                activeTab === 'data'
                  ? 'bg-orange-50 text-orange-700 ring-1 ring-orange-200/80'
                  : 'text-slate-600 hover:bg-slate-50'
              ]"
            >
              Registros ({{ tableDetail.total }})
            </button>

            <button
              type="button"
              @click="activeTab = 'schema'"
              :class="[
                'px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer',
                activeTab === 'schema'
                  ? 'bg-orange-50 text-orange-700 ring-1 ring-orange-200/80'
                  : 'text-slate-600 hover:bg-slate-50'
              ]"
            >
              Estructura y Columnas ({{ tableDetail.columns.length }})
            </button>

            <button
              type="button"
              @click="activeTab = 'sql'"
              :class="[
                'px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer',
                activeTab === 'sql'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              ]"
            >
              Consola SQL
            </button>
          </div>

          <span v-if="selectedTable" class="px-3 py-1 rounded-lg bg-slate-100 text-[11px] font-mono font-semibold text-slate-700">
            Tabla: {{ selectedTable }}
          </span>
        </div>

        <!-- PESTAÑA 1: REGISTROS -->
        <div v-if="activeTab === 'data'" class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div class="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <input
              v-model="searchQuery"
              type="text"
              :placeholder="`Buscar en ${selectedTable || 'la tabla'}...`"
              class="w-full sm:w-72 px-3.5 py-2 bg-slate-50 focus:bg-white border border-slate-200/90 focus:border-orange-500 rounded-xl text-xs text-slate-800 outline-none"
            />

            <button
              v-if="selectedTable"
              type="button"
              @click="openNewRowModal"
              class="px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer self-start sm:self-auto"
            >
              + Insertar Fila
            </button>
          </div>

          <div v-if="loadingTable" class="p-10 text-center text-xs text-slate-400">
            Cargando registros de {{ selectedTable }}...
          </div>

          <div v-else-if="tableDetail.rows.length === 0" class="p-10 text-center text-xs text-slate-400">
            No hay filas en esta tabla para el filtro actual.
          </div>

          <div v-else class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead class="bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase">
                <tr>
                  <th class="px-3 py-3 whitespace-nowrap">rowid</th>
                  <th
                    v-for="col in tableDetail.columns"
                    :key="col.cid"
                    class="px-3 py-3 whitespace-nowrap"
                  >
                    <div class="flex items-center gap-1">
                      <span>{{ col.name }}</span>
                      <span v-if="col.pk" class="text-[9px] px-1 rounded bg-amber-100 text-amber-800">PK</span>
                    </div>
                    <span class="block text-[9px] font-normal text-slate-400 lowercase">{{ col.type || 'ANY' }}</span>
                  </th>
                  <th class="px-4 py-3 text-right whitespace-nowrap">Acciones</th>
                </tr>
              </thead>

              <tbody class="divide-y divide-slate-100 text-xs">
                <tr
                  v-for="row in tableDetail.rows"
                  :key="row._rowid_"
                  class="hover:bg-slate-50/70 transition-colors"
                >
                  <td class="px-3 py-2.5 font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                    {{ row._rowid_ }}
                  </td>

                  <td
                    v-for="col in tableDetail.columns"
                    :key="col.cid"
                    class="px-3 py-2.5 max-w-60"
                  >
                    <input
                      v-if="editingRowId === row._rowid_"
                      v-model="editingRowDraft[col.name]"
                      type="text"
                      class="w-full min-w-28 px-2 py-1 bg-white border border-orange-400 rounded-lg text-xs text-slate-900 outline-none"
                    />
                    <span
                      v-else
                      class="block truncate text-slate-800"
                      :title="String(row[col.name] ?? 'NULL')"
                    >
                      <span v-if="row[col.name] === null" class="italic text-slate-300">NULL</span>
                      <template v-else>{{ row[col.name] }}</template>
                    </span>
                  </td>

                  <td class="px-4 py-2.5 text-right whitespace-nowrap">
                    <div v-if="editingRowId === row._rowid_" class="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        @click="saveEditedRow(row._rowid_)"
                        class="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold text-[11px] cursor-pointer"
                      >
                        Guardar
                      </button>
                      <button
                        type="button"
                        @click="cancelEditRow"
                        class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 font-semibold text-[11px] cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>

                    <div v-else class="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        @click="startEditRow(row)"
                        class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-orange-50 text-slate-700 hover:text-orange-700 font-semibold text-[11px] cursor-pointer"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        @click="deleteRow(row._rowid_)"
                        class="px-2.5 py-1 rounded-lg bg-red-50/80 hover:bg-red-100 text-red-600 font-semibold text-[11px] cursor-pointer"
                      >
                        Borrar
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Paginación -->
          <div class="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>
              Página <strong class="text-slate-800">{{ currentPage }}</strong> de {{ totalPages }} ({{ tableDetail.total }} filas)
            </span>
            <div class="flex items-center gap-2">
              <button
                type="button"
                :disabled="pageOffset === 0"
                @click="pageOffset = Math.max(0, pageOffset - pageSize); loadTableData()"
                class="px-3 py-1.5 rounded-lg bg-slate-100 disabled:opacity-40 font-semibold text-slate-700 cursor-pointer"
              >
                Anterior
              </button>
              <button
                type="button"
                :disabled="pageOffset + pageSize >= tableDetail.total"
                @click="pageOffset += pageSize; loadTableData()"
                class="px-3 py-1.5 rounded-lg bg-slate-100 disabled:opacity-40 font-semibold text-slate-700 cursor-pointer"
              >
                Siguiente
              </button>
            </div>
          </div>
        </div>

        <!-- PESTAÑA 2: ESTRUCTURA Y COLUMNAS -->
        <div v-if="activeTab === 'schema'" class="space-y-5">
          <form
            @submit.prevent="submitAddColumn"
            class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4"
          >
            <div class="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 class="text-sm font-bold text-slate-900">Agregar Columna a "{{ selectedTable }}"</h2>
                <p class="text-xs text-slate-400">Ejecuta ALTER TABLE ADD COLUMN de forma segura</p>
              </div>
              <button
                type="button"
                @click="dropSelectedTable"
                class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-red-50 hover:bg-red-100 text-red-700 border border-red-200/80 cursor-pointer"
              >
                Eliminar Tabla
              </button>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Nombre columna</label>
                <input
                  v-model="newColumn.name"
                  placeholder="ej. department"
                  required
                  class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-orange-500"
                />
              </div>

              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Tipo SQLite</label>
                <select
                  v-model="newColumn.type"
                  class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-orange-500"
                >
                  <option v-for="t in sqliteTypes" :key="t" :value="t">{{ t }}</option>
                </select>
              </div>

              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Valor por defecto</label>
                <input
                  v-model="newColumn.defaultValue"
                  placeholder="Opcional (ej. 0, 'TI')"
                  class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-orange-500"
                />
              </div>

              <div class="flex items-center justify-between gap-2">
                <label class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input v-model="newColumn.notNull" type="checkbox" class="rounded text-orange-600" />
                  NOT NULL
                </label>
                <button
                  type="submit"
                  class="px-4 py-2 rounded-xl text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white cursor-pointer"
                >
                  + Agregar
                </button>
              </div>
            </div>
          </form>

          <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            <div class="px-5 py-3.5 border-b border-slate-100">
              <h3 class="text-xs font-bold text-slate-800 uppercase tracking-wider">Columnas Actuales</h3>
            </div>

            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs">
                <thead class="bg-slate-50 text-[11px] font-bold text-slate-400 uppercase border-b border-slate-100">
                  <tr>
                    <th class="px-5 py-3">CID</th>
                    <th class="px-4 py-3">Columna</th>
                    <th class="px-4 py-3">Tipo</th>
                    <th class="px-4 py-3">Restricciones</th>
                    <th class="px-4 py-3">Default</th>
                    <th class="px-5 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr v-for="col in tableDetail.columns" :key="col.cid" class="hover:bg-slate-50/70">
                    <td class="px-5 py-3 font-mono text-slate-400">{{ col.cid }}</td>
                    <td class="px-4 py-3 font-mono font-bold text-slate-900">{{ col.name }}</td>
                    <td class="px-4 py-3 font-mono text-slate-600">{{ col.type || 'DYNAMIC' }}</td>
                    <td class="px-4 py-3 space-x-1">
                      <span v-if="col.pk" class="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                        PRIMARY KEY
                      </span>
                      <span v-if="col.notnull" class="px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold">
                        NOT NULL
                      </span>
                    </td>
                    <td class="px-4 py-3 font-mono text-slate-500">{{ col.dflt_value ?? 'NULL' }}</td>
                    <td class="px-5 py-3 text-right space-x-1.5">
                      <button
                        type="button"
                        @click="renameColumnPrompt(col.name)"
                        class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-orange-50 text-slate-700 hover:text-orange-700 font-semibold text-[11px] cursor-pointer"
                      >
                        Renombrar
                      </button>
                      <button
                        v-if="!col.pk"
                        type="button"
                        @click="dropColumn(col.name)"
                        class="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 font-semibold text-[11px] cursor-pointer"
                      >
                        Eliminar
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div v-if="tableDetail.createSql" class="p-4 bg-slate-900 text-emerald-300 font-mono text-xs overflow-x-auto">
              <pre>{{ tableDetail.createSql }}</pre>
            </div>
          </div>
        </div>

        <!-- PESTAÑA 3: CONSOLA SQL -->
        <div v-if="activeTab === 'sql'" class="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 class="text-sm font-bold text-slate-900">Consola SQL Nativa (node:sqlite)</h2>
              <p class="text-xs text-slate-400">Ejecuta SELECT, PRAGMA, UPDATE, ALTER TABLE, CREATE INDEX o CREATE TABLE</p>
            </div>

            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="snip in sqlQuickSnippets"
                :key="snip.label"
                type="button"
                @click="sqlInput = snip.sql"
                class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-orange-50 text-slate-600 hover:text-orange-700 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                {{ snip.label }}
              </button>
            </div>
          </div>

          <textarea
            v-model="sqlInput"
            rows="6"
            spellcheck="false"
            class="w-full p-3.5 rounded-xl bg-slate-950 text-emerald-300 font-mono text-xs leading-relaxed outline-none border border-slate-800 focus:border-orange-500"
          ></textarea>

          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] text-slate-400">
              Las consultas de escritura modifican la base de datos inmediatamente.
            </span>
            <button
              type="button"
              :disabled="sqlRunning"
              @click="runSqlQuery"
              class="px-5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white disabled:opacity-50 cursor-pointer"
            >
              {{ sqlRunning ? 'Ejecutando...' : 'Ejecutar SQL' }}
            </button>
          </div>

          <div v-if="sqlError" class="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs font-mono text-red-700">
            {{ sqlError }}
          </div>

          <div v-if="sqlResult" class="space-y-3 pt-2 border-t border-slate-100">
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-emerald-700">
                {{
                  sqlResult.type === 'QUERY'
                    ? `${sqlResult.rowCount} fila(s) obtenidas en ${sqlResult.durationMs} ms`
                    : `${sqlResult.message} (${sqlResult.durationMs} ms)`
                }}
              </span>
              <button
                v-if="sqlResult.type === 'QUERY' && sqlResult.rows?.length"
                type="button"
                @click="downloadSqlResultCsv"
                class="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-[11px] cursor-pointer"
              >
                Exportar CSV
              </button>
            </div>

            <div v-if="sqlResult.type === 'QUERY' && sqlResult.rows?.length" class="overflow-x-auto border border-slate-200/80 rounded-xl">
              <table class="w-full text-left text-xs">
                <thead class="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500">
                  <tr>
                    <th v-for="col in sqlResult.columns" :key="col" class="px-3 py-2.5 whitespace-nowrap">
                      {{ col }}
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 font-mono text-[11px]">
                  <tr v-for="(r, idx) in sqlResult.rows" :key="idx" class="hover:bg-slate-50">
                    <td v-for="col in sqlResult.columns" :key="col" class="px-3 py-2 max-w-72 truncate">
                      {{ r[col] === null ? 'NULL' : r[col] }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Modal: Insertar Nueva Fila -->
    <div
      v-if="newRowModalOpen"
      @click.self="newRowModalOpen = false"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4"
    >
      <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full p-6 space-y-4 max-h-[85dvh] overflow-y-auto">
        <div class="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 class="text-sm font-bold text-slate-900">Nueva fila en "{{ selectedTable }}"</h3>
          <button @click="newRowModalOpen = false" class="text-slate-400 hover:text-slate-600 cursor-pointer">&times;</button>
        </div>

        <form @submit.prevent="submitNewRow" class="space-y-3">
          <div v-for="col in tableDetail.columns" :key="col.cid">
            <label class="block text-[11px] font-semibold text-slate-600 mb-1">
              {{ col.name }} <span class="text-slate-400 font-normal">({{ col.type || 'ANY' }})</span>
            </label>
            <input
              v-model="newRowDraft[col.name]"
              type="text"
              :placeholder="col.pk ? 'Auto (dejar vacío)' : 'Valor'"
              class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-orange-500"
            />
          </div>

          <div class="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              @click="newRowModalOpen = false"
              class="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-600 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              class="px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 text-white cursor-pointer"
            >
              Insertar Registro
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- Modal: Crear Nueva Tabla -->
    <div
      v-if="createTableModalOpen"
      @click.self="createTableModalOpen = false"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4"
    >
      <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-3xl w-full p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
        <div class="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 class="text-sm font-bold text-slate-900">Crear Nueva Tabla en SQLite</h3>
            <p class="text-xs text-slate-400">Define el nombre de la tabla y sus columnas</p>
          </div>
          <button @click="createTableModalOpen = false" class="text-slate-400 hover:text-slate-600 cursor-pointer">&times;</button>
        </div>

        <form @submit.prevent="submitCreateTable" class="space-y-4">
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Nombre de la tabla</label>
            <input
              v-model="newTableName"
              placeholder="ej. audit_logs"
              required
              class="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono outline-none focus:border-orange-500"
            />
          </div>

          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-slate-700">Columnas</span>
              <button
                type="button"
                @click="addDraftTableColumn"
                class="px-2.5 py-1 rounded-lg bg-orange-50 text-orange-700 text-xs font-semibold cursor-pointer"
              >
                + Añadir Columna
              </button>
            </div>

            <div
              v-for="(col, idx) in newTableColumns"
              :key="idx"
              class="p-3 rounded-xl bg-slate-50 border border-slate-200/80 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
            >
              <input
                v-model="col.name"
                placeholder="nombre_columna"
                required
                class="sm:col-span-3 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono outline-none"
              />
              <select
                v-model="col.type"
                class="sm:col-span-2 px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold outline-none"
              >
                <option v-for="t in sqliteTypes" :key="t" :value="t">{{ t }}</option>
              </select>
              <input
                v-model="col.defaultValue"
                placeholder="Default"
                class="sm:col-span-2 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs outline-none"
              />
              <div class="sm:col-span-4 flex flex-wrap items-center gap-2.5 text-[11px] font-semibold text-slate-600">
                <label class="inline-flex items-center gap-1 cursor-pointer">
                  <input v-model="col.primaryKey" type="checkbox" /> PK
                </label>
                <label v-if="col.primaryKey && col.type === 'INTEGER'" class="inline-flex items-center gap-1 cursor-pointer">
                  <input v-model="col.autoIncrement" type="checkbox" /> AI
                </label>
                <label class="inline-flex items-center gap-1 cursor-pointer">
                  <input v-model="col.notNull" type="checkbox" /> NN
                </label>
                <label class="inline-flex items-center gap-1 cursor-pointer">
                  <input v-model="col.unique" type="checkbox" /> UQ
                </label>
              </div>
              <button
                type="button"
                @click="removeDraftTableColumn(idx)"
                class="sm:col-span-1 text-red-500 hover:text-red-700 font-bold text-sm cursor-pointer text-right"
              >
                &times;
              </button>
            </div>
          </div>

          <div class="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              @click="createTableModalOpen = false"
              class="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-600 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              class="px-4 py-2 rounded-xl text-xs font-semibold bg-orange-600 text-white cursor-pointer"
            >
              Crear Tabla
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>