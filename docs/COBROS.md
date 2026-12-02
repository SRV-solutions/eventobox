# Cobros y facturación de Event Box

Cada empresa paga el **abono de su plan en dólares** (o el de su acuerdo especial), cobrado **en pesos al
dólar blue** ([dolarapi.com](https://dolarapi.com)) y por **transferencia** al alias de SRV. Event Box
arma el cobro, emite la **Factura C** en ARCA y se la muestra a la empresa con el alias para pagar.

## Cómo funciona cada mes

1. **El día 5** (`BILLING_CHARGE_DAY`), desde las 9, Event Box arma el cobro de cada empresa que debe el mes:
   abono en USD × dólar blue de ese momento, redondeado a la centena. Ese monto queda **fijo** y vence el
   **día 10** (`BILLING_GRACE_DAYS`).
2. Emite la **Factura C** en ARCA por ese monto: servicio del 1 al último día del mes, vencimiento del pago el 10.
3. **Mail**, solo si está activado *Avisar por mail a las empresas* (viene **apagado**): a la empresa (su email y
   sus administradores) le llega el monto, el vencimiento, el **alias** y el número de factura. Si cargaste un mail
   en *Mandarme cada aviso a*, ese aviso te llega a vos, marcado "Solo a SRV" cuando la empresa no lo recibió.
4. En **Mi empresa** el administrador ve el monto a transferir, el alias (con botón para copiar), la factura en
   PDF y el historial de facturas.
5. Cuando llega la transferencia: **Panel SRV → empresa → ✓ (Llegó la transferencia)**. El mes queda pago
   (y sale el aviso de pago recibido, con la misma regla de mails). "Registrar pago" hace lo mismo con el cobro ya armado.

Si no paga, hasta el 10 sigue entrando con un aviso; después la app se bloquea y solo el administrador entra a
ver el abono. Los datos no se tocan.

### Quién recibe el cobro automático

| Situación de la empresa | ¿Se arma solo? |
| --- | --- |
| Debe el mes (al día o en gracia) | Sí, el día 5 |
| En prueba, o cubierta hasta una fecha de este mes | Cuando termina (el programador revisa todos los días) |
| Mes ya pago | No |
| Bloqueada (debe meses anteriores) | No: se arregla a mano |
| Desbloqueada a mano | No: se le arma con «Armar cobro» en su ficha |
| Suspendida | No |
| Acuerdo especial a USD 0 | No |

El programador corre cada hora entre las 9 y las 21 (hora argentina) a partir del día de cobro: si el servidor
estuvo caído el 5, lo hace apenas vuelve. Hay **un solo cobro por empresa y mes** (lo garantiza la base).

## Panel SRV → Cobros del mes

- **Cargar alias / Configurar**: alias (obligatorio), titular, CUIT, banco y CBU/CVU. **Sin alias no se arma
  ningún cobro.** Interruptores: armar los cobros solos el día de cobro, emitir la factura en ARCA al armarlos y
  **Avisar por mail a las empresas** (apagado de entrada). *Mandarme cada aviso a*: tu mail, para ver cada aviso.
- **Armar cobros ahora**: lo mismo que corre solo el día 5, para cuando quieras adelantarlo. Muestra qué pasó con
  cada empresa.
- **Probar ARCA**: prueba certificado, inicio de sesión y punto de venta sin emitir nada, y dice el motivo exacto
  si algo falla.
- En la ficha de cada empresa: **✓** confirma la transferencia, **↻** emite o reintenta la factura y **Armar cobro
  del mes** lo arma para esa empresa aunque esté en prueba o bloqueada.
- **Desbloquear** (en la ficha de una empresa bloqueada o en gracia): entra normal hasta la fecha que elijas aunque
  deba el abono. No registra pagos, no factura y no manda mails; no se le arma el cobro automático mientras dure.
  **Quitar desbloqueo** la devuelve a su estado según los pagos.

### Si una empresa no paga una factura ya emitida

La factura sale antes del cobro. Si la empresa se da de baja sin pagar, anulala con una **Nota de Crédito C** en
ARCA (Comprobantes en línea, asociada a la factura). Event Box todavía no la emite sola.

---

## ARCA: factura electrónica

Event Box usa los servicios web oficiales de ARCA, sin intermediarios ni costo:

- **WSAA**: con tu certificado pide un ticket de acceso (dura 12 h y se guarda en la base).
- **WSFEv1**: con ese ticket pide el **CAE** de cada factura.

Emite **Factura C** (monotributo). Si SRV factura como **sociedad (SAS, SRL) o responsable inscripto**,
corresponde Factura A/B con IVA: avisá y se agrega.

La factura va al **CUIT** que la empresa cargó en Mi empresa, con su condición frente al IVA; sin CUIT, a
consumidor final. Lleva el **QR obligatorio de ARCA** y el PDF se descarga desde Mi empresa o el Panel SRV.

Necesitás **clave fiscal nivel 3**.

### 1. Clave privada y pedido de certificado

```bash
cd api
yarn arca:csr 20XXXXXXXXX "Tu nombre o razón social"
```

Deja en `api/arca/` (fuera del repositorio) `eventbox.key`, la clave privada, y `eventbox.csr`, el pedido.
**La clave no se comparte ni se sube a ningún lado.** Sirve el mismo `.csr` para homologación y producción.

Si preferís openssl, es lo mismo:

```bash
openssl genrsa -out eventbox.key 2048
openssl req -new -key eventbox.key -subj "/C=AR/O=TU NOMBRE/CN=eventbox/serialNumber=CUIT 20XXXXXXXXX" -out eventbox.csr
```

### 2. Probar en homologación (sin validez fiscal)

1. En ARCA con clave fiscal: **Administrador de Relaciones de Clave Fiscal → Adherir servicio → ARCA →
   Servicios interactivos → "WSASS - Autogestión Certificados Homologación"**. Salí y volvé a entrar.
2. En **WSASS → Nuevo certificado**: nombre `eventbox`, pegá el contenido de `eventbox.csr` y guardá el
   certificado que devuelve como `api/arca/eventbox-homo.crt`.
3. En **WSASS → Crear autorización a servicio**: el certificado `eventbox` y el servicio **wsfe**.
4. En `api/.env`:

   ```env
   ARCA_CUIT=20XXXXXXXXX
   ARCA_CERT=arca/eventbox-homo.crt
   ARCA_KEY=arca/eventbox.key
   ARCA_POINT_OF_SALE=1
   ARCA_PRODUCTION=false
   ```

5. `yarn dev`, y en el **Panel SRV → Probar ARCA** tiene que decir "homologación". Armá un cobro: la factura
   sale con la leyenda "HOMOLOGACIÓN — SIN VALIDEZ FISCAL".

### 3. Pasar a producción

1. **Administrador de Relaciones de Clave Fiscal → Adherir servicio → ARCA → Servicios interactivos →
   "Administración de Certificados Digitales"** (si no lo tenés).
2. **Administración de Certificados Digitales → Agregar alias**: `eventbox`, subí `eventbox.csr`. Entrá al
   alias y descargá el certificado: `api/arca/eventbox.crt`.
3. **Administrador de Relaciones de Clave Fiscal → Nueva relación → Buscar → ARCA → WebServices →
   "Facturación Electrónica"**. En *Representante* elegí el certificado `eventbox` y confirmá.
4. **Administración de puntos de venta y domicilios → A/B/M de Puntos de venta → Agregar**: un número nuevo
   (por ejemplo 2), sistema **"Factura Electrónica - Monotributo - Web Services"** y el domicilio. Tiene que ser
   uno **nuevo**: el que usás en Comprobantes en línea no sirve para web services.
5. En **Railway → servicio de la API → Variables**:

   | Variable | Valor |
   | --- | --- |
   | `ARCA_CUIT` | Tu CUIT, sin guiones |
   | `ARCA_CERT` | El contenido completo de `eventbox.crt` (desde `-----BEGIN CERTIFICATE-----`) |
   | `ARCA_KEY` | El contenido completo de `eventbox.key` |
   | `ARCA_POINT_OF_SALE` | El número del paso 4 |
   | `ARCA_PRODUCTION` | `true` |
   | `ARCA_ISSUER_NAME` | Nombre o razón social, como figura en ARCA |
   | `ARCA_ISSUER_ADDRESS` | Domicilio fiscal |
   | `ARCA_ISSUER_IIBB` | Ingresos brutos (número o "Exento") |
   | `ARCA_ISSUER_ACTIVITY_START` | Inicio de actividades (dd/mm/aaaa) |

   El certificado y la clave se pegan tal cual, con sus saltos de línea. Si el editor no los acepta, pegalos en
   una sola línea con `\n` en lugar de cada salto.
6. Cuando Railway termine de desplegar: **Panel SRV → Probar ARCA**. Tiene que decir "producción", listar tus
   puntos de venta y el último comprobante.
7. **Panel SRV → Cobros del mes → Cargar alias.** Desde ahí, el día 5 se arma todo solo.

**Ojo:** no uses el certificado de producción en tu computadora mientras lo usa el servidor. ARCA da un solo
ticket por certificado cada 12 horas; si lo pide otro, falla con "ya posee un TA válido". En tu computadora,
homologación. **Probar ARCA** muestra cuándo vence el certificado: renovalo antes desde Administración de
Certificados Digitales.

---

## Mercado Pago (programado, apagado)

El administrador podría pagar con **Pagar con Mercado Pago** en Mi empresa. Si el cobro del mes ya está armado,
se paga ese mismo monto (el de la factura). Mercado Pago avisa a `POST /billing/mercadopago/webhook`; Event Box
consulta el pago real, verifica el monto y lo aprueba.

1. [Mercado Pago Developers](https://www.mercadopago.com.ar/developers/panel/app): creá una aplicación
   (Checkout Pro) y copiá el **Access Token** de producción a `MP_ACCESS_TOKEN`.
2. **Webhooks**: URL `https://TU-API/billing/mercadopago/webhook`, evento **Pagos**, y la clave secreta en
   `MP_WEBHOOK_SECRET`.
3. `API_PUBLIC_URL` (URL pública de la API) y `APP_URL` (URL del front).
