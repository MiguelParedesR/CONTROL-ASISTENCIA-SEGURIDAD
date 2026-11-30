# V17: modelo exacto de referencia (NO PRODUCCIÓN)

Esta rama prepara la sustitución del motor heurístico; no modifica el generador
de producción, la base de datos ni el rol guardado. No incluye datos personales
ni calendarios de colaboradores reales.

## Comprobación independiente
```sh
python -m pip install scipy==1.17.0
python auditoria/optimizador_exacto.py --self-test
python auditoria/optimizador_exacto.py < candidatos.json
```

El modelo selecciona una alternativa por ciclo, protege la secuencia nocturna,
mide cobertura por unión de intervalos y optimiza TPP1, TPP2, TPP3, TPP4
lexicográficamente. Se limita a los horarios nominales estándar y a candidatos
previamente válidos. Un óptimo de cobertura no es un rol integral certificado.

## Contrato del reemplazo
1. Reconstruir descansos desde un antecedente verificable, conservar vacaciones
   y condiciones autorizadas, no reiniciar artificialmente al cambiar el mes.
2. Generar candidatos para ciclos completos, incluyendo el horizonte siguiente
   cuando un ciclo lo atraviese; no forzar borradores futuros incorrectos.
3. Respetar prohibiciones y turnos fijos, mantener el local por ciclo; el local
   habitual no es una restricción general.
4. Optimizar cobertura prioritaria, evitar apoyos redundantes injustificados,
   y luego distribuir horas extras conforme a cargos y reglas individuales.
5. Auditar el resultado completo y no guardar automáticamente. Distinguir falta
   de capacidad demostrada de una búsqueda sin certificado.
6. Integrar un solucionador compatible con el Web Worker y validar la exportación
   real antes de considerar la reconstrucción completa.

Pendiente: integración en navegador, candidatos multimes, horarios parametrizados,
objetivos económicos y auditoría integral. No desplegar esta rama como V17 final.
