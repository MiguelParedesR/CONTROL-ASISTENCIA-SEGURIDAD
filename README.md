# CCTV — Rol de servicios v4

Aplicación estática, sin npm, Supabase, dependencias externas ni workflows propios. La rama contiene únicamente el sistema nuevo. El código no incluye nombres, remuneraciones, marcaciones ni programaciones reales.

## Uso
Abrir el sitio, cargar el respaldo JSON local (contiene datos personales, no subirlo a GitHub). Editar las celdas del rol. Una cobertura en otro local se muestra como TPPx con el color del turno; se guardan ambos campos separadamente. A12 remoto se muestra A12 amarillo. Configurar feriados y parámetros por periodo. El corte H.E. es del día 19 previo al 18 actual. Exportar respaldo regularmente.

Control y auditoría RRHH son independientes. Salarios son estimaciones, no planilla. Las condiciones no laboradas no generan H.E.; no se aplican descuentos no verificados. El historial está almacenado por fecha y las bases por periodo. Los feriados se guardan por fecha. Cambiar un feriado histórico recalcula el periodo correspondiente, por lo que debe respaldarse antes de hacerlo.

## Publicación
GitHub Pages > Deploy from a branch > cctv-rol-v4 / root, si el plan y las reglas de costo lo permiten. Pages utiliza internamente un despliegue de Actions incluso desde rama. No cambiar visibilidad del repositorio. No cargar respaldos privados al sitio. Sin sincronización multiusuario, autenticación ni respaldo remoto. Los datos viven en IndexedDB en el navegador; borrar datos del sitio puede eliminarlos.

## Alcance pendiente
Importación nativa XLSX y conciliación de nuevos archivos RRHH mediante asistente de carga, PWA instalable, cierre inmutable, automatización de pruebas de interfaz y verificación en Pages. CSV de control y JSON de restauración disponibles.

## V5
Exportación XLSX local del mes visible: cuadrícula CCTV con título y locales combinados, 12 filas si se usa el respaldo original, Calibri, dimensiones y leyenda de referencia. Se muestran todos los días, no las columnas ocultas ni las secciones auxiliares del archivo original. Los horarios se editan por periodo, REM hereda A12. Blanco con código significa local habitual; OTRO usa lila. No se publica el histórico privado. El sistema de almacenamiento conserva el nombre IndexedDB y formato de respaldo de V4. No se requiere build ni CDN.

## V6.1: despliegue estático con Vue 3
Vue 3.5.22 (distribución global de producción) y ExcelJS 4.4.0 se sirven localmente desde vendor/, sin CDN ni instalación npm. El rol y la auditoría se renderizan como componentes Vue. Las otras vistas conservan el motor y la UI V5.1; la base IndexedDB mantiene el mismo nombre y esquema. No se requiere workflow de compilación. La auditoría importa XLSX con valores almacenados, homologa nombres/DNI, conserva el corte y compara rol vs RRHH; no certifica pagos. El recálculo histórico usa las reglas configuradas y puede señalar diferencias con el archivo, no presupone la fórmula de futuros meses. Los binarios de terceros proceden de cdnjs/cdnjs y conservan sus licencias. No se conecta a Supabase. No se suben datos reales.

## V7.2
Editor de rol con digitación directa, flechas, Enter/Tab, F2, selección por arrastre y Shift+flechas, Ctrl+C/V, Supr, Ctrl+Z/Y, aplicación de turno o condición a rangos. La paleta identifica cobertura; no se altera el motor de fórmulas ni la exportación del rol. Dashboard y superficies sin tarjetas. Sincronización automática con Supabase después de autenticar y aceptar la copia inicial mediante envío o recuperación. Guardado local persistente y cola de envíos con control de revisión. Si falla queda en pausa; no se descartan los cambios locales. Auth requiere alta administrativa. No se publica ningún dato real. Consultar DESIGN.md.

V7.5: importación de rol mensual XLSX hasta 25 MB; valida título, días, locales y colaboradores, colores directos y temas de plantilla original (3, 7, 8 con tinte 0.4). Reemplaza solo el rol del mes; se puede deshacer. Control H.E. exporta XLSX nativo.

V8: pestañas mensuales persistentes y grilla compacta de ancho adaptable; el formato de exportación no cambia.

V8: libro centralizado en Supabase. Sin cuentas individuales ni persistencia local activa; acceso mediante enlace privado de 256 bits, no publicado en el repositorio. El fragmento URL es la capacidad de acceso: debe mantenerse privado. RPC con hash y control de revisión; guardado inmediato, cola en memoria, avisos Realtime sin datos de personal y consulta de respaldo cada 5 s. Si hay conflicto o conexión fallida, no se sobreescribe el servidor; exporta el respaldo o reconcilia antes de cerrar. Migración inicial opcional del IndexedDB anterior, solo lectura y previa confirmación. No se garantiza el guardado de cambios pendientes si se cierra antes de recibir confirmación.

V9: acceso con PIN único compartido, sin cuentas ni registro. PIN configurado exclusivamente en PostgreSQL (bcrypt); cinco fallos consecutivos bloquean el acceso durante diez minutos. Sesión aleatoria de 12 horas mantenida solo en memoria; cerrar sesión revoca el token. El enlace V8 queda deshabilitado al activar la migración. Three.js 0.160.1 autohospedado (MIT), mascota original con mirada, privacidad y fallback SVG. No se almacena el PIN en el repositorio. La longitud de tres dígitos es débil; el sistema no sustituye un control de identidad individual.

V9.1: mascota de respaldo HTML/CSS con mirada y privacidad sin GPU; Three.js se muestra exclusivamente tras su primer render exitoso. Diagnóstico DOM: mascotStage data-renderer (css/threejs), data-privacy (open/covered).

V10: sugerencia de rol por búsqueda diaria de patrones completos (2×12 o 3×8); las restricciones de descanso, vacaciones, turnos fijos y transición nocturna se aplican a las nuevas celdas. Se conservan los registros existentes, se muestran brechas y se exige confirmación antes de aplicar. OTRO = sin asignación compatible. La optimización es diaria y heurística para la prioridad económica mensual, no una garantía de cobertura interdiaria. Calendario nacional 2026–2027 y recurrencias legales para años siguientes sujetas a validación. Datos de cumpleaños y referencia solo en Supabase.

V11: vista Restricciones, matriz por operador (locales/turnos prohibidos, días y turno fijo), reglas de descanso y objetivo B8, prioridad personal TPP1; validación SQL y persistencia. Regeneración explícita de turnos del mes conservando otras condiciones y meses. Ranking mensual y de corte 19–18 separados. La sesión persiste por token opaco en localStorage, no por PIN ni datos de asistencia; se revoca al cerrar sesión. Las nuevas sesiones no caducan automáticamente; usar Cerrar sesión en equipos compartidos.

## V12: planificación con cobertura prioritaria
- Orden de decisión: restricciones individuales y descanso, cobertura TPP1–3, cobertura TPP4, asignación compatible, continuidad de turnos, objetivos económicos. Se exploran tres variantes deterministas, sin servicios de IA ni costes externos. No es un optimizador global con garantía matemática.
- Cobertura por unión de intervalos nominales, no suma de turnos duplicados. Se intenta asignar apoyo compatible si sobran operadores; el apoyo no añade cobertura y requiere revisión antes de aplicar.
- No iniciar turno de noche al cierre de ciclo diurno/tarde (activado por defecto y editable en Restricciones). Se mantiene el descanso; no se fuerza una cobertura imposible.
- Generar rol sugerido completa vacíos y repara exclusivamente fechas con OTRO, pudiendo redistribuir turnos de esos días, previa confirmación. Regenerar turnos permite reevaluar el mes completo. Conserva condiciones no laborales. Se reportan incompatibilidades de turnos históricos.
- Pruebas de regresión sintéticas: `node test-planificador.cjs` (5–12 operadores disponibles, prohibiciones, cierre de ciclo y reparación de OTRO). Sin datos reales.

V13: matriz de rotaciones excepcionales por operador: B8>A8, B8>A12 (incluye REM), C8>B8, C12>B8. Por defecto no se autorizan; solo B8>A8 para David por indicación del usuario. Se verifica el descanso nominal entre horarios (criterio interno: 12 h normal; excepciones explícitas nunca menos de 8 h; no es certificación legal). Primero escenarios sin excepciones, después autorizadas con penalización; no se usan para aumentar HE. La vista previa informa excepciones y la edición/pegado/importación avisan de nuevas rotaciones; cambios manuales requieren confirmación. No altera datos históricos ni fórmulas.

## V14: ciclos laborales y distribución por cargo
- Cargos editables en Restricciones (operador, asistente, asistente prioritario), persistidos y validados en Supabase. La clasificación no cambia el sueldo. Se mide la prioridad en mes y corte 19–18: asistentes ordinarios por debajo de operadores; el prioritario supera la media de los demás asistentes sin superar la media de operadores TPP2.
- Fase objetivo por ciclo, anclaje al local y preferencia por continuidad. Optimización económica mediante intercambios de bloques compatibles, sin agravar los indicadores de continuidad; no se cambian descansos ni vacaciones confirmados. Búsqueda de variantes y ventanas alrededor de brechas. La cobertura y las prohibiciones son prioritarias. Los objetivos económicos o de continuidad que no se alcanzan se advierten, no se maquillan. Motor heurístico, no certificado de óptimo.
- Web Worker para calcular sin bloquear la interfaz. La vista previa muestra cargos, continuidad y promedios; exige una propuesta vigente antes de aplicar. Los datos reales y conciliaciones de identidad permanecen en Supabase, no en GitHub.

V14: una propuesta con brecha crítica, pendientes OTRO o rotaciones no autorizadas exige confirmación adicional. La búsqueda por ventanas contabiliza también los pendientes fuera de la ventana; no se ocultan al comparar escenarios.

V14.1: bases salariales iniciales desde configuración privada de Supabase, por cargo y asignación familiar individual. Se crean automáticamente las remuneraciones faltantes al crear una hoja; la edición de un periodo no modifica los demás. Las fórmulas y adicionales existentes no cambian. Los valores precargados no equivalen a una boleta verificada.

## V15 — ciclos completos
Con continuidad activada (predeterminada), ambos botones evalúan el mes completo, preservando D/VAC y condiciones no laborales. El motor selecciona la familia del ciclo, nunca corta día/tarde para noche y nunca propone ciclos nocturnos consecutivos. Las variaciones A8/A12 o C8/C12 no cambian la familia. El ciclo mixto concentra B8 al final; la única excepción a esa forma es una transición B8>A8 autorizada necesaria para continuar un ciclo histórico. La búsqueda de cobertura respeta la familia y puede proponer cambios excepcionales de local; se enumeran los cambios, desviaciones del patrón ideal, brechas y objetivos económicos incumplidos antes de confirmar. No se promete cobertura global óptima; se conserva la alternativa de desactivar la regla editable. Worker y dependencias versionadas conjuntamente.

V15: auditoría independiente del rol resultante bloquea aplicación cuando detecta mezcla noche/día en un ciclo, ciclos nocturnos consecutivos o exceso B8. Los conflictos de un mes siguiente ya registrado se informan para regeneración cronológica. Las propuestas con brechas o desviaciones requieren confirmación adicional. Las reglas históricas no se modifican automáticamente.
