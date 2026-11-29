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

## V6 – rama de modernización incremental
React 19 + Vite + ExcelJS. La auditoría está migrada a React; el resto de vistas continúa con el motor V5.1 para preservar la cuadrícula y la base IndexedDB. npm install, npm test, npm run build. El artefacto dist se publica como sitio estático. No subir archivos reales o respaldos. La importación detecta HORAS/encabezados, requiere homologación y guarda por corte; reemplaza solo ese corte al confirmar. El recálculo de auditoría reproduce la regla histórica observada (no certificación legal), y separa diferencias frente al rol de pagos comprobados. Los importes son opcionales. Pendiente compilación, pruebas con archivos reales en navegador, migración de las restantes vistas y despliegue. No se cambia Pages en esta rama.