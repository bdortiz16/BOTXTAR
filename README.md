# Coinland

Control de gastos e inversiones. Responde tres preguntas: **cuánto tengo
invertido**, **cuánto produce** y **en qué está**.

---

## Que hace

- **Inversiones.** Un lote, un carro, un préstamo, un negocio. Cada una con su
  categoría, su fecha y con quién es.
- **Movimientos.** Todo el dinero que entra y sale pasa por una sola tabla, con
  cinco tipos:

  | Tipo | Que significa | Efecto |
  | --- | --- | --- |
  | Aporte | Dinero que pones | Sube el capital |
  | Retiro | Capital que recuperas | Baja el capital, no es ganancia |
  | Rendimiento | Lo que generó (intereses, renta, utilidad) | Suma al resultado |
  | Gasto | Lo que costó | Resta del resultado |
  | Ingreso | Dinero que entra sin venir de una inversión | Suma al resultado |

- **Cifras derivadas**, nunca escritas a mano:
  - `capital = aportes − retiros`
  - `producido = rendimientos − gastos`
  - `rentabilidad = producido / aportado`
- **Gráficos**: en qué está repartido el capital (dona), cómo ha crecido mes a
  mes (área), qué inversión produce más y en qué se van los gastos (barras).
- **Exportación** a CSV, una fila por movimiento.

### Por que la rentabilidad se mide sobre lo aportado

Prestas 10 millones, te devuelven los 10 y además 2 de intereses. El capital
vuelve a cero, así que dividir por el capital actual sería dividir por cero.
Sobre lo aportado sí dice algo: ganaste 2 sobre 10, un 20%. Hay una prueba que
cubre justo ese caso.

### Por que el dinero no usa numeros normales

Con `Number`, `0.1 + 0.2` da `0.30000000000000004`. En una cartera de cientos
de millones eso son descuadres que después no se explican. Todos los importes
se manejan como enteros `BigInt` escalados a 8 decimales y solo se redondean al
mostrarlos. Los campos aceptan `83000000`, `83.000.000` o `83'000.000` y
agrupan los miles mientras escribes, así que se ve lo que se registra.

---

## Instalacion

Requiere **Node.js 22.5 o superior**. En local no hace falta base de datos: usa
el SQLite que ya trae Node.

```bash
npm install
cp .env.example .env
npm start                 # http://localhost:3000
```

Pruebas:

```bash
npm test                                                  # contra SQLite
PGTEST_URL=postgres://usuario@host:5432 npm run test:pg   # contra Postgres
```

## Configuracion

| Variable | Para que sirve |
| --- | --- |
| `POSTGRES_URL` / `DATABASE_URL` | Base Postgres. **Obligatoria en Vercel.** Sin ella se usa SQLite en disco. |
| `SESSION_SECRET` | Firma de la sesión. Opcional: si falta, se genera y se guarda sola. |
| `SIGNUP_CODE` | Código de invitación para crear cuentas desde la página. |
| `APP_USERS` | Cuentas de respaldo por variable, como `bryan:clave`. Opcional. |
| `CURRENCY` / `CURRENCY_DECIMALS` | Moneda y decimales. Por defecto `COP` sin centavos. |
| `TIMEZONE` | Zona horaria de las fechas por defecto. |
| `ALLOW_ANONYMOUS` | Modo sin clave para trastear en local. Se ignora en producción. |

> **Nada de esto bloquea el arranque.** La app funciona sin ninguna variable
> configurada y muestra los avisos dentro, en la pantalla de inicio.

### Cuentas

La página pública (`/`) tiene **Ingresar** y **Crear cuenta**; la aplicación
vive en `/app`.

- La **primera cuenta** se crea sin código y queda como administrador.
- A partir de ahí hace falta `SIGNUP_CODE`. Configúralo apenas crees la tuya.
- Las claves se guardan con **scrypt**, con sal distinta por usuario.

### Modo de prueba (sin base de datos)

En Vercel sin `POSTGRES_URL` la app **funciona igual** pero guarda en `/tmp`,
que se borra cuando la instancia se recicla. Sirve para revisar la interfaz, no
para llevar tus cuentas. La app lo avisa en pantalla, y el login lo dice tal
cual cuando ya no queda ninguna cuenta, en vez de culpar a la clave.

---

## El sistema de diseño

Verde y blanco, con tema claro y oscuro. Lo que se puede medir está cubierto
por pruebas (`test/design.test.js`), no queda a criterio:

- **Contraste**: cada par de color con texto se comprueba contra 4.5:1, en los
  dos temas.
- **Áreas táctiles**: 44pt mínimo. Un botón pequeño reduce el texto, nunca el
  área donde se toca.
- **Escala tipográfica**: nueve estilos, ninguno bajo los 11pt mínimos; el
  cuerpo en 17pt, que además evita el zoom al enfocar un campo.
- **Material translúcido** solo en la capa funcional (barras y avisos), con
  respaldo sólido donde no se puede desenfocar.
- **Gráficos accesibles**: cada uno lleva texto alternativo con sus datos, y la
  leyenda los repite en texto. Los casos límite están cubiertos: un solo sector
  se dibuja como anillo y no como arco, un solo mes avisa en vez de dibujar una
  línea de un punto, y los nombres se escapan.

---

## Como esta hecho

Una sola dependencia de interfaz (Express) y `pg` para producción. La base es
SQLite a través del módulo `node:sqlite` que ya viene con Node, así que en
local no hay que compilar ni levantar nada.

```
src/
  server.js       arranque de Express y manejo de errores
  config.js       variables de entorno y avisos
  db/
    index.js      elige el motor según el entorno
    schema.js     esquema y categorías iniciales
    sqlite.js     motor local
    postgres.js   motor de producción
  money.js        aritmética exacta (BigInt escalado a 8 decimales)
  finance.js      inversiones, movimientos y cifras derivadas
  reports.js      panel, series para los gráficos y CSV
  routes/api.js   API HTTP
  auth.js         sesión firmada con HMAC
  users.js        cuentas, con scrypt
  secret.js       clave de sesión, generada y guardada sola
public/
  index.html      página pública
  app.html        la aplicación
  charts.js       gráficos en SVG, sin librerías
test/             64 pruebas, que corren contra SQLite y contra Postgres
```

## Despliegue en Vercel

Trae `vercel.json` y `api/index.js`, así que Vercel lo detecta solo.

1. **Storage → Create Database → Postgres**, conectada al proyecto.
2. Variables: `SIGNUP_CODE`, y `TIMEZONE` si no es Bogotá.
3. Desplegar. Las tablas y las categorías se crean en la primera visita.
