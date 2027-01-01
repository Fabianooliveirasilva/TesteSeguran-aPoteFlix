# Auditoría de seguridad y correcciones: Flix de Pote

[English](REPORT.en.md) · **Español** · [Português](RELATORIO.pt-BR.md)

**Fecha:** 1 de enero de 2027 · **Commit auditado:** `e1652de` · **Commit con todas las correcciones:** `e3c83e3`

## Resumen

Flix de Pote es un servicio de streaming creado para ser atacado: un laboratorio local con cuatro fallas de seguridad que el usuario activa de una en una. De ahí surge la pregunta que esta auditoría buscó responder: **con todas las fallas desactivadas, ¿la aplicación es realmente segura y las fallas quedan aisladas?**

- **25 hallazgos:** 12 vulnerabilidades, 8 mejoras de hardening y 5 defectos funcionales. Ninguno fue crítico ni alto.
- **Los 25 están resueltos:** 24 en el código, mediante pull requests, y uno al actualizar Node en la máquina de la auditoría.
- **Las pruebas pasaron de 11 a 63**, y la CI las ejecuta en tres versiones de Node en cada pull request.
- **Las cuatro fallas intencionales siguen ahí.** Son el propósito del laboratorio, y las 16 combinaciones posibles se comportaron como se esperaba.

![Catálogo de Flix de Pote](images/catalog.jpg)

## Autoría

- **El laboratorio** fue creado por Douglas Lockshield y se publica bajo la [licencia MIT](../LICENSE).
- **La auditoría, las correcciones, las pruebas nuevas y la CI** son de Fabiano Oliveira Silva, con Claude Code, un agente de programación con IA. Fabiano definió el alcance y las reglas, autorizó cada etapa, aprobó las reglas de negocio e hizo el merge de cada pull request. Los agentes de IA ejecutaron el análisis y escribieron el código, las pruebas y este informe.

## Alcance y reglas

La auditoría cubrió los 18 endpoints de la API, la interfaz web, la base SQLite, los 68 paquetes fijados y los scripts de inicio. Se realizó en una copia local, en `127.0.0.1`, con datos ficticios.

Reglas acordadas de antemano: sin objetivos externos, sin pruebas destructivas, sin fuerza bruta contra servicios reales y sin cambios en el código hasta presentar los hallazgos y autorizar las correcciones.

## Método

1. **Primero, el plan.** Se aprobó antes de ejecutar cualquier prueba.
2. **Diez revisiones especializadas:** arquitectura, OWASP, API, frontend, backend, base de datos, cadena de suministro, infraestructura, lógica de negocio y control de calidad.
3. **Validación independiente.** La última revisión intentó refutar a las demás. Ningún hallazgo se refutó por completo, pero cinco se acotaron porque exageraban el riesgo.
4. **Herramientas como apoyo.** Semgrep, Gitleaks, npm audit, Trivy y OSV no señalaron problemas. Todos los hallazgos surgieron de leer el código y probar la aplicación en ejecución.
5. **Corregir y volver a probar.** Los ataques se repitieron contra el código corregido, en Chromium y por HTTP.

## Resultados

| Severidad | Localhost | Expuesto en red |
|---|---:|---:|
| CRITICAL | 0 | 0 |
| HIGH | 0 | 0 |
| MEDIUM | 0 | 3 |
| LOW | 7 | 14 |
| INFORMATIONAL | 13 | 3 |

Cada hallazgo tiene dos clasificaciones porque el riesgo depende de dónde se ejecuta la aplicación. La tabla no incluye los cinco defectos funcionales. Cuando la severidad es menor de lo que sugiere el CVSS, el motivo es el contexto: datos ficticios y una contraseña pública.

## Hallazgos en detalle

Las capturas provienen de ejecuciones reales: el mismo script contra el código original y contra el código corregido.

### POTE-007: cambiar el plan de la víctima desde otro puerto

La cookie de sesión usaba `SameSite=Strict`, que parece protección suficiente contra solicitudes falsificadas. No lo es: los navegadores ignoran el puerto al decidir qué es el mismo sitio. Cualquier página servida desde otro puerto de la misma máquina podía actuar en nombre del usuario conectado.

**Prueba:** João empieza con el plan de pago Pote Família y una página en otro puerto envía una sola solicitud.

| Antes | Después |
|---|---|
| ![Página de suscripción con la cuenta pasada al plan Free](images/csrf-before.jpg) | ![Página de suscripción con la cuenta todavía en Pote Família](images/csrf-after.jpg) |

*Antes, João pierde el plan de pago. Después, la solicitud recibe 403 y el plan se conserva.*

**Corrección ([#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1)):** el servidor rechaza las escrituras desde otro origen mediante cabeceras que los scripts de una página no pueden falsificar. Fragmento de [src/app.js](../src/app.js):

```js
const site = req.headers['sec-fetch-site'];
if (site && site !== 'same-origin' && site !== 'none') return true;
```

Si falta esa cabecera, el servidor compara `Origin` con `Host`.

### POTE-008: la aplicación responde a cualquier nombre

El servidor aceptaba cualquier cabecera `Host`. Es un requisito previo del DNS rebinding, en el que un sitio malicioso apunta su propio dominio a la máquina de la víctima.

**Prueba:** el navegador abre la aplicación como `http://evil.example` e intenta iniciar sesión.

| Antes | Después |
|---|---|
| ![La aplicación, con sesión iniciada, servida bajo el nombre evil.example](images/host-before.jpg) | ![Error JSON que indica que el Host no está permitido](images/host-after.jpg) |

*Antes, el inicio de sesión funciona bajo el nombre del atacante. Después, el servidor responde 403, "Host não permitido" ("Host no permitido").*

**Corrección ([#2](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/2)):** una lista de nombres permitidos en [src/network.js](../src/network.js). Solo se demostró el requisito previo; el ataque completo, con un cambio real de DNS, no se probó.

### POTE-009: la aplicación dentro de una página ajena

Otro sitio podía mostrar la aplicación con la sesión iniciada dentro de un iframe, que es la base del clickjacking.

| Antes | Después |
|---|---|
| ![Otro sitio que muestra la aplicación con sesión iniciada dentro de un iframe](images/iframe-before.jpg) | ![Otro sitio que muestra un iframe vacío](images/iframe-after.jpg) |

*La barra amarilla pertenece a la página del atacante simulado. Tras la corrección, el navegador se niega a cargar la aplicación en el iframe.*

**Corrección ([#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6)):** `frame-ancestors 'none'` y `X-Frame-Options: DENY`.

### POTE-011: un cierre de sesión que no ocurrió

Si la solicitud de cierre de sesión fallaba, la interfaz mostraba igualmente la pantalla de inicio. En un equipo compartido, el usuario se iría con la sesión abierta.

| Antes | Después |
|---|---|
| ![Pantalla de inicio de sesión sin ningún aviso](images/logout-before.jpg) | ![Catálogo con un aviso de que el cierre de sesión falló y la cuenta sigue conectada](images/logout-after.jpg) |

*La misma falla de red en ambos casos. Tras la corrección, el mensaje dice que no fue posible salir y que la cuenta sigue conectada.*

**Corrección ([#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3)):** la pantalla solo cambia cuando el servidor confirma el cierre.

### POTE-017: perder días pagados sin aviso

No es una vulnerabilidad, sino una regla de negocio que perjudicaba al cliente: cambiar de plan descartaba los días restantes sin decirlo.

| Antes | Después |
|---|---|
| ![Checkout sin mención a los días perdidos](images/plan-change-before.jpg) | ![Checkout que avisa que se perderán 30 días de Pote Família](images/plan-change-after.jpg) |

*Tras la corrección, el checkout informa que el cambio descarta 30 días de Pote Família y pide confirmación.*

**Corrección ([#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7)):** aviso y confirmación en la interfaz. Una llamada directa a la API sigue sin pedirla.

### POTE-005: un inicio de sesión congela a todos

La verificación de la contraseña era síncrona, así que todo el servidor se detenía en cada inicio de sesión. Durante 10 inicios de sesión, una página estática tardaba **410 ms**. Con la corrección, tardó **11 ms**.

**Corrección ([#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3)):** scrypt asíncrono, con un máximo de dos verificaciones a la vez y una cola limitada, en [src/passwords.js](../src/passwords.js). El límite importa: sin él, los inicios de sesión ocuparían los hilos que Node también usa para leer archivos.

### POTE-012: el servidor vulnerable que no terminaba

Cerrar un ejercicio de forma abrupta podía dejar el servidor vulnerable en ejecución sin que nadie lo notara. La primera corrección dependía de señales y falló cuando se eliminaba el propio `npm`, porque el shell intermedio no las reenvía. La versión final vigila el proceso padre y termina cuando este desaparece ([src/parent.js](../src/parent.js), [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4)).

## Todos los hallazgos

INFO equivale a INFORMATIONAL. Un guion indica que el CVSS o el pull request no se aplica.

| ID | Hallazgo | Tipo | OWASP 2021 | Localhost | Red | CVSS 3.1 | Corrección | PR |
|---|---|---|---|---|---|---|---|---|
| POTE-001 | El modo seguro hereda fallas `LAB_*` sin avisar | Vulnerabilidad | A05 | LOW | MEDIUM | – | `npm start` ignora las variables heredadas y la terminal informa el modo activo | [#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1) |
| POTE-002 | Exposición en red mediante `HOST`, sin barrera | Vulnerabilidad | A05 / A02 / A07 | INFO | MEDIUM | 6.3 | Un `HOST` externo exige `--allow-lan`; siempre se rechaza con una falla activa | [#2](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/2) |
| POTE-003 | Cualquier usuario borra los datos de todos | Vulnerabilidad | A01 | INFO | MEDIUM | 4.6 | La restauración solo funciona con el servidor en localhost; si no, 403 | [#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7) |
| POTE-004 | Inicio de sesión sin límite de intentos | Vulnerabilidad | A07 | INFO | LOW | 4.3 | Bloqueo de hasta 5 min tras 10 errores por cuenta e IP, o 30 por IP | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-005 | El inicio de sesión bloquea todo el servidor | Vulnerabilidad | A04 | INFO | LOW | 4.3 | scrypt asíncrono con cola limitada | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-006 | La sesión nunca expira en el servidor | Vulnerabilidad | A07 | INFO | LOW | 4.2 | Vencimiento en el servidor a los 7 días | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-007 | CSRF desde otro puerto del mismo host | Vulnerabilidad | A01 | LOW | LOW | 4.2 | Las escrituras desde otro origen reciben 403 | [#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1) |
| POTE-008 | `Host` arbitrario aceptado (requisito previo de DNS rebinding) | Vulnerabilidad | A05 | LOW | LOW | 5.0 | Solo se aceptan direcciones IP, `localhost` y el nombre configurado | [#2](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/2) |
| POTE-009 | Sin protección contra iframes | Hardening | A05 | INFO | LOW | 3.1 | `frame-ancestors 'none'` y `X-Frame-Options: DENY` | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-010 | Los errores del cliente se vuelven 500 y llenan el log | Vulnerabilidad | A05 | INFO | LOW | 0.0 | La entrada malformada devuelve 4xx, sin traza en el log | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-011 | Un cierre de sesión fallido parece exitoso | Vulnerabilidad | A07 | LOW | LOW | 2.9 | La interfaz avisa de la falla y mantiene la cuenta visible | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-012 | El servidor vulnerable queda huérfano | Vulnerabilidad | A05 | LOW | LOW | – | El servidor termina junto con quien lo inició, incluso vía `npm` | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-013 | Sesiones legibles en el archivo de la base | Hardening | A02 | INFO | LOW | 4.4 | Solo se guarda el SHA-256 de cada token; archivo con modo 0600 | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-014 | No se registran eventos de seguridad | Hardening | A09 | INFO | LOW | – | Registro JSON estructurado, sin contraseñas, tokens ni correos | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-015 | Pedidos y sesiones crecen sin límite | Vulnerabilidad | A04 | INFO | LOW | 3.5 | Pedido pendiente reutilizado; 50 pedidos listados; 20 sesiones por cuenta | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-016 | Un cupón reactiva un plan caro vencido | Defecto funcional | A04 | INFO | INFO | – | Con el plan vencido, el cupón otorga el plan de pago básico | [#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7) |
| POTE-017 | Cambiar de plan descarta los días restantes | Defecto funcional | A04 | INFO | LOW | – | La interfaz informa los días perdidos y pide confirmación | [#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7) |
| POTE-018 | `DB_PATH` puede dañar la base de otro proyecto | Hardening | A04 | LOW | LOW | – | Una base ajena se rechaza antes de cualquier escritura | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-019 | La carga inicial y las migraciones no son atómicas | Hardening | A04 / A08 | LOW | LOW | – | Creación y migración en una sola transacción | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-020 | La aplicación no inicia en Node 22, pese al README | Defecto funcional | A05 | MEDIUM | MEDIUM | – | Versiones admitidas corregidas: Node 24.12+, o 25.1+ en la línea 25 | [#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1) |
| POTE-021 | Las cuentas de prueba comparten salt y hash | Hardening | A02 | INFO | INFO | – | Un salt por cuenta | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-022 | Respuestas privadas sin `no-store` | Hardening | A05 | INFO | INFO | – | La API responde con `Cache-Control: no-store` | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-023 | Dos procesos en la misma base causan 500 | Defecto funcional | A04 | INFO | INFO | – | Una base por ejercicio y espera de hasta 2 s por bloqueo | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-024 | La suscripción de fin de mes se desborda | Defecto funcional | A04 | INFO | INFO | – | Vencimiento limitado al último día del mes | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-025 | Node sin correcciones de seguridad recientes | Hardening | A06 | INFO | INFO | – | Máquina de la auditoría actualizada a Node 26.15.1; sin cambio de código | – |

Los PR #2, #3 y #4 llegaron a `main` mediante el [#5](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/5).

## Lo que resistió

Estos ataques fallaron tanto antes como después de las correcciones:

- acceder a pedidos o datos de otro usuario;
- inyección SQL, XSS almacenado y path traversal;
- cambiar el propio plan desde el perfil, con el ejercicio desactivado;
- canjear un cupón o pagar un pedido dos veces: 30 solicitudes simultáneas, un solo éxito;
- abrir contenido Premium con una cuenta Free.

## Pruebas y CI

| | Antes | Después |
|---|---:|---:|
| Pruebas automatizadas | 11 | 63 |
| Verificaciones de CI por pull request | 0 | 4 |

Las 63 pruebas pasan en Node 24.12.0, 25.1.0, 26.13.1 y 26.15.1. La base de datos también se probó fuera de la suite: 38 cierres forzados durante su creación, y las 38 bases se recuperaron.

El [workflow](../.github/workflows/testes.yml) ejecuta la suite en tres versiones de Node y comprueba que las dependencias no tengan fallas conocidas y que sus firmas sean válidas. Solo tiene permiso de lectura y sus acciones están fijadas por commit.

![Ejecución de GitHub Actions con cuatro trabajos exitosos](images/github-actions.jpg)

![Lista de pull requests integrados](images/pull-requests.jpg)

## Lecciones aprendidas

- **Una prueba debe fallar antes de la corrección.** Una prueba de migración pasaba incluso con el código antiguo. Se reescribió hasta que detectó el defecto.
- **Los pull requests apilados requieren cuidado.** Los PR #2 a #4 se integraron en ramas intermedias, por lo que sus correcciones no estaban en `main`. Revisar `main` después del merge lo reveló, y el [#5](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/5) lo resolvió. Todos los PR posteriores apuntaron directamente a `main`.
- **Herramientas sin alertas no significan una aplicación sin problemas.** Los escáneres no encontraron nada, y la auditoría encontró 25 elementos.

## Límites

**La ausencia de hallazgos no demuestra seguridad.** No se verificó lo siguiente:

- la aplicación expuesta en una red real y el ataque completo de DNS rebinding;
- navegadores distintos de Chromium;
- carga sostenida;
- el código fuente de los 68 paquetes;
- la corrección del proceso huérfano en Windows.

Siguen abiertos tres efectos secundarios de los ejercicios. Solo ocurren con una falla activada: una cuenta puede canjear el mismo cupón repetidamente en el modo de condición de carrera, un canje en curso sobrevive a la restauración de datos y los tokens de streaming expuestos son predecibles.

La aplicación sigue siendo un laboratorio de formación: la contraseña de prueba es pública y no hay TLS. No debe exponerse en una red.

## Cómo reproducirlo

Requiere Node.js 24.12 o posterior (25.1 o posterior en la línea 25).

```bash
git clone https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix.git
cd TesteSeguran-aPoteFlix
npm ci
npm test
```

Para ver el código original, use `git checkout e1652de`.

## Competencias demostradas

- **Seguridad de aplicaciones:** OWASP Top 10, CVSS 3.1, CSRF, DNS rebinding, clickjacking, sesiones, límite de intentos.
- **Backend:** Node.js, Express, SQLite, transacciones, concurrencia.
- **Calidad:** pruebas de regresión, validación en un navegador real, GitHub Actions, auditoría de dependencias.
- **Proceso:** definición de alcance, priorización por riesgo, trabajo mediante pull requests y dirección de agentes de IA con aprobación humana en cada etapa.
