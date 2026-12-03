# Política de privacidad — Kairoseth Social Media Manager

> BORRADOR PARA REVISIÓN DEL RESPONSABLE — 2026-12-03. No es una política publicada ni una certificación de cumplimiento. Resolver las comprobaciones del documento operativo antes de utilizar datos reales.

## Responsable y contacto

[Confirmar identidad legal y datos de contacto del responsable de esta aplicación, así como datos del DPD si procede.] Kairoseth Social Media Manager es un proyecto de software independiente asociado a Emmake. No es un servicio oficial de LinkedIn ni está patrocinado por LinkedIn.

## Alcance

La versión de desarrollo está limitada al propietario autorizado. El conector de ChatGPT permite actualmente comprobar el estado del servicio; no ofrece acceso a datos de cuentas sociales ni permite publicar. La primera integración con LinkedIn se destina a verificar la cuenta personal que el titular decida vincular. La publicación y las funciones para terceros no forman parte de esta fase.

## Datos, origen y finalidades

Al vincular voluntariamente LinkedIn, se utilizan los permisos openid, profile y w_member_social. Este último se solicita para la futura función de publicación, que se mantiene desactivada durante la prueba. Se comprueba que el token pertenece a la aplicación, está activo, tiene los permisos previstos y no ha caducado. Mediante el endpoint oficial UserInfo se obtiene la identidad de la cuenta; el nombre se muestra en el terminal privado para confirmar que corresponde al perfil correcto. Se conserva el identificador de cuenta, los permisos, la caducidad y la vinculación local al propietario, junto con las credenciales necesarias. La respuesta de UserInfo puede incluir otros campos básicos de perfil, que esta versión no conserva. No se solicita el permiso de correo electrónico ni se accede a mensajes, contactos, ofertas de empleo o estadísticas privadas. No se utiliza la información de LinkedIn para entrenar modelos de IA, elaborar perfiles publicitarios o vender datos.

La conexión con ChatGPT utiliza una autorización OAuth separada y una identidad de propietario. Se trata información técnica de autenticación y seguridad necesaria para validar el acceso, mantener la sesión y proteger el servicio. El estado que devuelve actualmente la herramienta MCP no contiene información del perfil de LinkedIn.

## Bases jurídicas

La vinculación voluntaria y el acceso a la información de LinkedIn se basarán en el consentimiento informado (art. 6.1.a RGPD). No otorgarlo impide vincular LinkedIn, pero no impide comprobar el estado del conector. La protección de la infraestructura y la prevención de accesos no autorizados se basarán, cuando proceda, en el interés legítimo de garantizar la seguridad (art. 6.1.f RGPD), sujeto a la correspondiente ponderación. La atención de obligaciones legales se apoyará, cuando sean aplicables, en el art. 6.1.c RGPD. [Confirmar bases jurídicas y ponderación antes de publicar.]

## Destinatarios, alojamiento y transferencias

El servicio se ejecuta en infraestructura propia alojada por OVHcloud. Para la autorización y la validación del perfil se comunican a los endpoints oficiales de LinkedIn los datos necesarios para comprobar las credenciales. LinkedIn trata los datos de su plataforma según su propia política de privacidad: https://www.linkedin.com/legal/privacy-policy . El conector de ChatGPT intercambia información de autenticación y estado de servicio con OpenAI; la integración actual no transmite tokens, secretos ni datos del perfil de LinkedIn a ChatGPT.

[Confirmar entidad contratante de OVHcloud, región efectiva, encargados y acuerdos de tratamiento; identificar entidades y roles de LinkedIn y OpenAI, países, eventuales transferencias internacionales y garantías concretas aplicables, así como cómo obtener copia de ellas. No afirmar que todos los datos permanecen en la UE sin evidencia.]

## Conservación, seguridad y desconexión

En esta prueba, el paquete de credenciales de LinkedIn se guarda cifrado mediante AES-256-GCM en un directorio restringido al usuario de sistema autorizado. La clave se guarda en el mismo entorno privado, separada del archivo cifrado. El cifrado y los permisos reducen riesgos, pero no garantizan protección frente a una intrusión en el servidor.

La conservación se limita al período de autorización y necesidad de la prueba. No se renovarán tokens ni se actualizará el perfil automáticamente. Al finalizar la prueba, caducar la autorización, retirarse el consentimiento o solicitarse la supresión, se dejará de utilizar el token y se eliminarán los datos de LinkedIn almacenados, salvo obligación legal aplicable. La operación es manual y exclusiva del operador durante esta fase. [Confirmar el procedimiento de supervisión de caducidad, la exclusión de secretos de copias de seguridad y el plazo efectivo de registros técnicos antes de autorizar la primera vinculación.] No se deben incluir las credenciales en registros, repositorios públicos ni conversaciones.

El titular puede retirar el acceso de la aplicación en Configuración y privacidad de LinkedIn → Privacidad de datos → Otras aplicaciones → Servicios permitidos. También puede contactar con el responsable para solicitar la desconexión y la supresión de los datos conservados en el servicio. La retirada no afecta a la licitud de tratamientos anteriores. No se debe confundir revocar el permiso en LinkedIn con borrar los datos locales: se realizarán ambas operaciones cuando proceda.

## Derechos

Se pueden ejercer los derechos de acceso, rectificación, supresión, limitación, oposición y portabilidad cuando procedan, y retirar el consentimiento en cualquier momento, a través del contacto del responsable indicado en esta política. Se podrá reclamar ante la Agencia Española de Protección de Datos (https://www.aepd.es/). No se realizan decisiones individuales automatizadas con efectos jurídicos o análogamente significativos.

## Cambios

Antes de introducir nuevas redes, publicación, analítica, tratamiento de datos de terceros o nuevos usos de IA, se revisará esta información y se solicitará una nueva autorización cuando corresponda.
