# Conectar las redes

Cada red pide que la app esté registrada antes de dejarla publicar. Se hace una vez. Las claves van en las variables de entorno del servidor, nunca en el repositorio ni en un chat.

En los ejemplos, `https://TU-DIRECCION` es el valor de `BASE_URL`.

## Facebook e Instagram

Hace falta una página de Facebook que administres. Para Instagram, además, una cuenta profesional (creador o empresa) vinculada a esa página. Un perfil personal no sirve.

1. En [developers.facebook.com](https://developers.facebook.com) creá una app de tipo empresa.
2. Agregá el inicio de sesión con Facebook y los permisos de páginas e Instagram: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic` e `instagram_content_publish`.
3. En la configuración del inicio de sesión, cargá esta dirección de retorno:
   `https://TU-DIRECCION/api/connect/meta/callback`
4. Copiá el identificador y la clave secreta de la app a `META_APP_ID` y `META_APP_SECRET`.
5. En Cadencia, entrá a Cuentas y elegí Conectar Facebook e Instagram. Marcá las páginas que quieras usar.

Con las cuentas de quienes tienen un rol en la app alcanza el acceso estándar. Para conectar cuentas de clientes, Meta exige revisar la app y verificar la empresa.

Instagram descarga las fotos y los videos desde tu servidor. Por eso no se puede publicar en Instagram desde `localhost`.

## X

1. En la consola de desarrolladores de X creá un proyecto con una app y cargá crédito: la API se paga por uso.
2. Activá OAuth 2.0 como aplicación web confidencial, con permiso de lectura y escritura.
3. Cargá esta dirección de retorno:
   `https://TU-DIRECCION/api/connect/x/callback`
4. Copiá el Client ID y el Client Secret a `X_CLIENT_ID` y `X_CLIENT_SECRET`.
5. En Cadencia, entrá a Cuentas y elegí Conectar X.

Al 31 de diciembre de 2026, crear un posteo costaba US$ 0,015, o US$ 0,20 si incluía un enlace. El editor avisa cuando un texto para X lleva enlace.

## Lo que todavía no está

- **TikTok:** una app sin auditar solo puede publicar en privado.
- **LinkedIn:** es posible y el motor admite sumarlo como otro archivo en `server/networks/`.
