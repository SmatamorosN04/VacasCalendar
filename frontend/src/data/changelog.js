export const APP_VERSION = '1.5';

export const CHANGELOG_RELEASES = [
  {
    version: '1.5',
    date: ' 02 de Diciembre 2026',
    title: 'Control de Workday, Proyección de Saldo y Exportaciones',
    highlights: [
      
        {
        tag: 'Historial',
        tagClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
        title: 'Filtros avanzados y búsqueda en Mi Saldo e Historial',
        description:
          'Filtra tus solicitudes por tipo de ausencia, estado, registros pendientes de subir a Workday o busca por fecha y notas, además de filtrar movimientos por tipo y año.'
      },
      {
        tag: 'Administración',
        tagClass: 'bg-orange-50 text-orange-700 border-orange-200/80',
        title: 'Mapa de calor anual por colaborador',
        description:
          'Nueva matriz mensual en Analítica para visualizar la carga de vacaciones y ausencias por colaborador durante el año y exportarla a CSV.'
      },
      {
        tag: 'Sistema',
        tagClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
        title: 'Panel de novedades por actualización',
        description:
          'Ahora recibirás un resumen automático cada vez que se publiquen mejoras en la plataforma.'
      },

      {
        tag: 'Calendario',
        tagClass: 'bg-orange-50 text-orange-700 border-orange-200/80',
        title: 'Widget flotante de ausencias del equipo',
        description:
          'Consulta rápidamente desde la esquina inferior derecha quién tiene ausencias en los próximos 7 días y durante el mes actual.'
      },
      {
        tag: 'Perfil',
        tagClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
        title: 'Cambio único de usuario de acceso y resumen anual',
        description:
          'Se habilitó la edición de usuario de acceso por única vez, límite de 30 caracteres en nombre visible y resumen anual en Mi Perfil.'
      }
    ]
  },
  {
    version: '1.4',
    date: 'Noviembre 2026',
    title: 'Analítica Mensual y Personalización de Distintivos',
    highlights: [
      {
        tag: 'Analítica',
        tagClass: 'bg-purple-50 text-purple-700 border-purple-200/80',
        title: 'Gráfica de vacaciones agendadas por mes',
        description:
          'Visualización mensual de la distribución de vacaciones del equipo para anticipar picos de ausencia.'
      }
    ]
  }
];