# Importación masiva de notas

## Recuperar el archivo de beneficios

1. Esperar a que Firebase vuelva a permitir verificar los permisos. Usar una cuenta de administrador con correo verificado. Evitar ejecutar dos importadores a la vez.
2. En el panel administrativo, entrar directamente a **Importar CSV**. La pestaña de gestión de notas sí consulta toda la colección.
3. Para la interrupción de la versión anterior, elegir el archivo original `data_to_import/beneficios_uruguay_20261214/spotheon_beneficios_uy_20261216.csv`. Conservar el mapeo de `id`, `contentFormat`, `group`, `updatedAt`, `expiresAt` y las coordenadas. Mantener marcada la opción de omitir duplicados.
4. Pulsar **Verificar duplicados y preparar plan**. La revisión hace lecturas. Antes de confirmar, comprobar que se planean cero actualizaciones. Si hay 780 coincidencias previas, deberían quedar 2.670 altas. Si hay 800, deberían quedar 2.650. Estos cálculos suponen que no hay otras coincidencias ni filas inválidas. Revisar el manifiesto si los resultados difieren. No dar por supuesto el resultado del lote 40.
5. Consultar el consumo real en Firebase y dejar margen para las funciones de servidor y el resto de la aplicación. Iniciar la importación cuando haya recursos suficientes. Se puede pausar o cancelar entre lotes. Salir del panel pide una pausa. Descargar el manifiesto JSON, que incluye el historial de errores y la configuración.
6. En la nueva versión, al volver a la misma cuenta, origen y perfil de navegador, abrir la herramienta y elegir **Verificar y reanudar**. Un lote incierto se consulta por ID antes de avanzar. Si todos los documentos reflejan los valores esperados y cambiaron de versión, se cuentan como verificados. Si las precondiciones originales siguen vigentes se puede reenviar el lote. Si hay discrepancias, se detiene. Revisar el manifiesto y los documentos afectados antes de preparar otro plan. No importar el CSV de pendientes en paralelo.
7. Borrar la copia local tras conservar el informe. IndexedDB guarda los datos del CSV, incluso notas privadas, sin cifrado adicional. Hay un plan por base y cuenta en cada origen. Borrar el almacenamiento del sitio, cambiar de navegador o usar una sesión privada que ya se cerró impide recuperar esa copia. Si se pierde, repetir la comprobación del archivo original con omisión de duplicados. No se restaura desde el JSON.

## Diagnóstico y costos

La versión anterior abría una suscripción administrativa completa al solicitar la herramienta. El mapa y las notas propias podían seguir recibiendo cambios. Cada nueva lista invalidaba la vista previa y repetía la validación y el procesamiento de Markdown. La escritura usaba una lista capturada al iniciar, mientras los indicadores se recalculaban con la lista viva. Una instantánea local podía incluir cambios aún pendientes. Por lo tanto, 800 coincidencias en pantalla no prueban 800 confirmaciones del servidor. La validación local no factura lecturas. El aviso de espera del SDK y el consumo agregado tampoco permiten identificar qué operación agotó los recursos.

Antes, para N notas iniciales y W altas visibles en la consulta administrativa, el orden de magnitud era N + W lecturas de esa suscripción, más las consultas públicas y propias coincidentes, reglas y reconexiones. No correspondía multiplicar toda la colección por cada lote. Ahora la suscripción completa solo se usa en gestión de notas. Se suspende la de reportes en el importador. Se suspenden las consultas públicas y propias y los listeners de celdas durante los envíos, con restauración al detenerse. La restauración puede volver a leer la vista actual. La comprobación del rol en useAdmin es puntual. Mapas incrustados, comentarios y gestión de mapas tienen consultas propias que no necesita el importador.

Mediciones con el CSV original y un almacén simulado que solo contiene el prefijo indicado. Las lecturas estimadas suman el mayor entre uno y el número de resultados de cada consulta. Las cifras espaciales son una proyección del código de functions/src/spatial.ts si está activo, sin reintentos. Las 3.450 notas son públicas.

| Previas | Consultas | Lecturas estimadas de revisión | Altas | Lotes de 50 | Lecturas espaciales adicionales | Escrituras totales con índice |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 689 | 689 | 3.450 | 69 | 27.600 | 34.500 |
| 780 | 612 | 1.314 | 2.670 | 54 | 21.360 | 26.700 |
| 800 | 610 | 1.330 | 2.650 | 53 | 21.200 | 26.500 |

Para un alta pública elegible, la función espacial lee nota, índice, celda fina y cinco resúmenes. Escribe celda, pin, cambio, cinco resúmenes e índice. Actualizaciones, mantenimiento, reintentos por contención, reglas de acceso, otros usuarios y listeners pueden modificar los totales. No se verificó el despliegue de esa función. Con el límite informado de 40.000 escrituras por día, 10.000 altas públicas con este índice excederían ampliamente el presupuesto diario. Dividir la operación entre jornadas usando pausas. El tamaño del lote cambia la cantidad de solicitudes, no el total de escrituras de notas.

## Diseño y límites

- Lecturas agrupadas por diez IDs y luego rangos de latitud para filas sin ID coincidente. Dos consultas simultáneas como máximo y un solo envío atómico en curso. El emulador rechazó grupos de 30 con las reglas actuales. Se comparan los dos ejes redondeados a seis decimales, texto y formato. La coincidencia solo de texto visible genera una advertencia. En zonas densas el costo depende de los candidatos. Más de 500 candidatos en una consulta detiene la revisión para evitar aceptar datos incompletos. En ese caso se puede subdividir el archivo. Si una sola latitud ya supera ese umbral, hará falta un índice más selectivo o revisar esa zona por separado.
- Las sugerencias de grupo proceden del archivo. Se aprovecha además la grafía de los grupos encontrados en las consultas. No se consulta el catálogo global. Se mantienen los IDs originales. Cuando faltan, la clave se deriva de autor, posición entre repeticiones y firma de contenido y ubicación. La unicidad entre IDs distintos se comprueba al planificar. Un escritor concurrente con otro ID podría crear contenido equivalente más tarde.
- Las operaciones REST usan la identidad Firebase del usuario, App Check cuando está configurado y las mismas reglas. Las altas exigen inexistencia y las actualizaciones exigen la versión leída. Una colisión detiene el lote atómico. Se evita combinar una cola de reintentos del SDK con reintentos manuales. Una espera prolongada se indica a los 15 segundos y un corte del transporte conserva la incertidumbre. El historial distingue rechazos, fallos de red y límites de recursos. El código de agotamiento no identifica por sí solo una cuota.
- El plan queda guardado una vez con la huella SHA-256 del texto decodificado, mapeo, valores por defecto y operaciones ordenadas. Cada envío guarda primero su intención y luego la confirmación. El cursor y el plan permiten reconstruir IDs confirmados, pendientes, omitidos y errores sin volver a procesar todo el archivo. El CSV parcial incluye las filas inciertas e inválidas y requiere conservar el mapeo y los valores por defecto. La vista previa muestra las primeras 100 filas de cada filtro.

## Verificación local

Ejecutar `npm test`, `npm run test:integration`, `npm run lint` y `npm run build`. La prueba de volumen usa el CSV real si está presente y datos sintéticos en su ausencia. La suite de integración usa demo-spotheon y los emuladores de Auth, Firestore y Functions. Los lotes de 20, 30 y 50 pasaron las reglas de creación. Se eligió 50 para reducir los envíos de 173 a 69, manteniendo acotado el lote incierto. Los tiempos de simulación excluyen la latencia de producción.

Referencias de Firebase sobre [cómputo de lecturas y listeners](https://firebase.google.com/docs/firestore/pricing), [precondiciones](https://firebase.google.com/docs/firestore/reference/rest/v1/Precondition) y [confirmación atómica](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/commit).

## Archivos modificados o agregados

| Área | Archivos |
| --- | --- |
| Panel y progreso | `src/components/AdminDashboard.tsx`, `src/components/AdminCsvImporter.tsx`, `src/components/CsvProgress.tsx`, `src/i18n.ts` |
| Plan, persistencia y ejecución | `src/hooks/useCsvImport.ts`, `src/lib/csv.ts`, `src/lib/csvPlan.ts`, `src/lib/csvCheckpoint.ts`, `src/lib/csvExecution.ts` |
| Acceso a Firestore | `src/firebase.ts`, `src/lib/csvFirestore.ts` |
| Suscripciones | `src/hooks/useImportActivity.ts`, `src/hooks/useNotes.ts`, `src/context/SpatialNotesContext.tsx`, `src/lib/spatialStore.ts` |
| Pruebas de componentes | `src/components/__tests__/AdminCsvImporter.test.tsx`, `src/components/__tests__/HelpAndAnnouncementsFlow.test.tsx` |
| Pruebas de lógica y suscripciones | `src/lib/__tests__/csvImport.test.ts`, `src/lib/__tests__/spatialStore.test.ts`, `src/hooks/__tests__/useNotes.test.tsx` |
| Emuladores | `tests/integration/csvImport.test.ts`, `tests/integration/firestore.test.ts` (se quitó un cuarto argumento de tiempo de espera redundante) |
| Verificaciones locales ignoradas por Git | `data_to_import/beneficios_uruguay_20261214/recuperacion/preview-group.test.ts` y `resume.test.ts` (solo tipos de TypeScript) |
| Guía | `docs/importacion-csv.md` |
