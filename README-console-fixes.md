Registro - Correcciones de consola
==================================

- Se eliminaron los 404/streaming errors ajustando la ruta de `ort.min.js` y `ort-wasm-*.wasm` para ONNX Runtime y degradando la carga a un hilo cuando `crossOriginIsolated` no esta disponible. Tambien se capturan fallos de `createSession` para evitar spam de proveedores.
- Los timeouts de inicializacion de V3 se acortaron y ahora, ante 401/403 de Hugging Face o CDN, se registra un unico warning y se conmuta automaticamente a modelos locales (V1/V2) sin romper el flujo de registro.
- Mediapipe `FaceLandmarker` ahora silencia el aviso W1101 (xnnpack) como `console.debug` para no contaminar el log principal.

Archivos requeridos en el servidor
----------------------------------

- Mantener disponibles en el origen los binarios `libs/onnx/ort-wasm*.wasm` y los modelos `libs/onnx/models/ultraface-320.onnx` y `face_recognition_sface_2021dec.onnx`. Si se despliega en CDN distinto, replicar exactamente la misma ruta `/libs/onnx/...`.
- No se anadieron nuevos artefactos; solo es imprescindible que los archivos anteriores existan. Si se hospeda en Netlify/CloudFront, verificar que las cabeceras permitan `Range` y respuestas 200/206 para `.wasm` y `.onnx`.

Recomendación para producción
-----------------------------

1. Hospedar los modelos ONNX y binarios WASM de forma local (`/libs/onnx/`) para evitar 401/403 de proveedores externos.  
2. Si se requiere usar Hugging Face, preparar un endpoint autenticado y actualizar las rutas en `face-rec-v3-onnx.js` con token seguro (no incluir en cliente).  
3. Validar en staging que `crossOriginIsolated` permanezca deshabilitado; en tal caso mantener `numThreads=1` como se hizo en la mitigacion actual.
