# Conectar las redes

Cada red pide que la app esté registrada antes de dejarla publicar. Se hace una vez. Las claves van en las variables de entorno del servidor, nunca en el repositorio ni en un chat.

En los ejemplos, `https://TU-DIRECCION` es el valor de `BASE_URL`. Los nombres de los botones son los que documenta cada red al 1 de enero de 2027 y pueden cambiar.

## Facebook e Instagram

Hace falta una página de Facebook que administres. Para Instagram, además, una cuenta profesional (creador o empresa) vinculada a esa página. Un perfil personal no sirve.

1. En [developers.facebook.com](https://developers.facebook.com) creá una app con la cuenta de Facebook que administra la página.
2. Elegí dos casos de uso: **Manage everything on your Page** y **Manage messaging & content on Instagram**. No hace falta conectar un portafolio comercial en ese momento.
3. En el caso de uso de páginas, agregá `pages_manage_posts` y `pages_read_engagement`. Fijate que también estén `business_management` y `pages_show_list`.
4. En el de Instagram, entrá a **API setup with Facebook Login** (no a la opción con inicio de sesión de Instagram) y agregá los permisos requeridos. Tienen que quedar `instagram_basic` e `instagram_content_publish`.
5. En **Facebook Login for Business > Settings**, cargá esta dirección en **Valid OAuth Redirect URIs**:
   `https://TU-DIRECCION/api/connect/meta/callback`
6. En **App settings > Basic**, completá el ícono, la categoría y estas direcciones:
   - Política de privacidad: `https://TU-DIRECCION/privacidad`
   - Borrado de datos: `https://TU-DIRECCION/privacidad#borrar`
7. De esa misma pantalla copiá el identificador y la clave secreta a `META_APP_ID` y `META_APP_SECRET`.
8. Publicá la app (**Publish**). Mientras está en desarrollo, lo que publica en la página solo lo ven las personas con un rol en la app.
9. En Cadencia, entrá a Cuentas y elegí Conectar Facebook e Instagram. Marcá las páginas que quieras usar.

Con las cuentas de quienes tienen un rol en la app alcanza el acceso estándar. Para conectar cuentas de clientes, Meta exige revisar la app y verificar la empresa.

Si al conectar Meta responde "Invalid Scopes", revisá que los permisos de los pasos 3 y 4 estén agregados. Si siguen fallando, creá una configuración en Facebook Login for Business con esos permisos y cargá su identificador en `META_CONFIG_ID`.

Si tu permiso sobre la página te lo dieron desde el administrador comercial de Meta, Instagram puede pedir además `ads_management` y `ads_read`. Cadencia no los pide hoy.

Instagram descarga las fotos y los videos desde tu servidor. Por eso no se puede publicar en Instagram desde `localhost`.

## X

1. En [console.x.com](https://console.x.com) creá una app y cargá crédito: la API se paga por uso y por adelantado.
2. En **User authentication settings**, elegí **Web App, Automated App or Bot**. Si pide permisos, elegí lectura y escritura.
3. Cargá esta dirección de retorno, igual y sin barra al final:
   `https://TU-DIRECCION/api/connect/x/callback`
   Como sitio web, poné `https://TU-DIRECCION`.
4. Copiá el Client ID y el Client Secret de OAuth 2.0 a `X_CLIENT_ID` y `X_CLIENT_SECRET`. El secreto se muestra una sola vez.
5. En Cadencia, entrá a Cuentas y elegí Conectar X.

Al 31 de diciembre de 2026, crear un posteo costaba US$ 0,015, o US$ 0,20 si incluía un enlace. El editor avisa cuando un texto para X lleva enlace.

## Lo que todavía no está

- **TikTok:** una app sin auditar solo puede publicar en privado.
- **LinkedIn:** es posible y el motor admite sumarlo como otro archivo en `server/networks/`.
