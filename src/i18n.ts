import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

const resources = {
  en: {
    translation: {
      release: { title: "What’s new in Spotheon", done: "Got it" },
      contact: {
        title: "Contact",
        close: "Close contact form",
        name: "Name (optional)",
        email: "Your email",
        message: "Message",
        send: "Send message",
        sending: "Sending…",
        sent: "Your message was sent.",
        invalid: "Enter a valid email address and a message.",
        rate_limited: "Too many messages. Please try again later.",
        error: "Your message couldn’t be sent. Please try again."
      },
      tour: {
        progress: "{{current}} of {{total}}",
        skip: "Skip tour",
        next: "Next",
        done: "Done",
        welcome: { title: "Welcome to Spotheon", description: "Explore notes tied to real places and leave your own. Here’s a quick tour of the map." },
        views: { title: "Explore the map", description: "Tap a pin to read its note. Open this menu to switch between the map and Nearby Notes." },
        location: { title: "Find your location", description: "Use this button to center the map on your location. Your browser may ask for permission." },
        groups: { title: "Filter by group", description: "Use this filter to choose which groups of notes appear on the map." },
        signIn: { title: "Sign in to drop a note", description: "Sign in with Google to unlock Drop a Note. Write your note, pick a spot on the map, and confirm the location." },
        create: { title: "Drop your first note", description: "Tap Drop a Note, write your note, then pick a spot on the map and confirm the location." }
      },
      nav: {
        map_view: "Map View",
        ar_view: "AR View",
        qr_notes: "QR Notes",
        nearby_notes: "Nearby Notes",
        change_view: "Change View",
        login_prompt: "To create notes, you must login.",
        login: "Login",
        logout: "Logout",
        hide_login_prompt: "Hide login banner",
        drop_note: "Drop a Note"
      },
      creator: {
        edit_note: "Edit Note",
        new_note: "New Note",
        listening: "Listening...",
        placeholder: "What's on your mind at this spot?",
        speech: "Speech",
        waiting: "Waiting...",
        clear_text: "Clear text",
        private: "PRIVATE",
        public: "PUBLIC",
        live: "LIVE",
        dropping: "Dropping...",
        drop_note_here: "Drop Note Here",
        enable_expiration: "Set expiration date",
        visible_until: "Visible until",
        expiration_helper: "The note will stop being publicly displayed after this date.",
        expiration_required: "Please select an expiration date.",
        expiration_invalid: "Please enter a valid date.",
        expiration_past: "The expiration date must be in the future.",
        expired_edit_notice: "This note is expired and hidden from the public. Pick a new future date or disable expiration to publish it again."
      },
      expiration: {
        expired_badge: "Expired",
        visible_until_short: "Visible until",
        expired_on: "Expired on",
        no_expiration: "No expiration"
      },
      splash: {
        heading: "Google Maps API Key Required",
        description: "To enable geolocated AR notes, you need to add your Google Maps API key.",
        instructions_heading: "Setup Instructions:",
        step1: "Get an API Key from the Google Cloud Console.",
        step2: "Open Settings (⚙️ gear icon, top-right).",
        step3: "Select Secrets.",
        step4: "Add GOOGLE_MAPS_PLATFORM_KEY as the name.",
        step5: "Paste your key as the value and press Enter.",
        footer: "The app will rebuild automatically once the key is added."
      },
      qr: {
        display: {
          title: "Note QR Code",
          description: "Scan this code to see the note in AR or QR mode.",
          download: "Download",
          share_text: "Scan this code to see the note!"
        },
        view: {
          scan_title: "Scan Note QR Code",
          captured_via: "Captured via QR",
          share_link: "Share link",
          you: "You",
          not_found: "The note could not be found. It might be private, deleted, or the QR code is invalid.",
          retry: "Scan Again",
          toggle_torch: "Toggle Light"
        }
      },
      anchor: {
        title: "Nearby Notes",
        search_placeholder: "Search notes or authors...",
        radius_label: "Search Radius",
        away: "away",
        audio_message: "Audio Message",
        view_on_map: "View on Map",
        generate_qr: "Generate QR Code",
        share_link: "Share Link",
        edit_note: "Edit Note",
        delete_note: "Delete Note",
        delete_confirm: "Are you sure you want to delete this note?",
        no_notes: "No notes found in this area...",
        created_by: "Created by",
        tab_nearby: "Nearby",
        tab_my_notes: "My Notes",
        no_my_notes: "You haven't created any notes yet.",
        renew_note: "Renew"
      },
      ar: {
        heading: "Heading: ",
        calibrating: "Calibrating compass...",
        edit_note: "Edit note"
      },
      speech: {
        stop: "Stop listening",
        listen: "Listen to note"
      },
      comments: {
        title: "Discussion",
        reply: "Reply",
        placeholder: "Add a reply...",
        no_comments: "No replies yet. Be the first to reply.",
        send: "Send",
        cancel: "Cancel",
        delete: "Delete",
        loading: "Loading discussion...",
        error: "Failed to load comments",
        character_limit: "Character limit reached"
      },
      consent: {
        banner_title: "Privacy & Cookie Consent",
        banner_desc: "We use Google Analytics and cookies to measure interactions and improve your experience in accordance with Google Consent Mode.",
        accept_all: "Accept All",
        reject_all: "Decline Non-Essential",
        customize: "Customize",
        save_preferences: "Save Preferences",
        preferences_title: "Cookie & Consent Preferences",
        necessary_title: "Strictly Necessary",
        necessary_desc: "Essential for core functionality such as user authentication, session security, and basic map controls. Cannot be disabled.",
        analytics_title: "Analytics & Statistics (Google Analytics)",
        analytics_desc: "Allows Google Analytics (analytics_storage) to measure visits, view navigation, and feature interactions to improve Spotheon.",
        marketing_title: "Personalization & Consent Signals",
        marketing_desc: "Allows Google Consent Mode signals (ad_storage, ad_user_data, ad_personalization) for conversion modeling and personalized experience.",
        always_active: "Always Active",
        manage_cookies: "Cookie Preferences"
      },
      cluster: {
        title: "{{count}} notes at this location",
        subtitle: "Select a note to view its full details",
        search_placeholder: "Filter notes in this group...",
        results_count: "Showing {{shown}} of {{total}}",
        no_results: "No matching notes in this group.",
        show_more: "Show {{count}} more ({{remaining}} remaining)",
        close: "Close group list",
        back_to_list: "Back to {{count}} notes",
        list_aria: "Notes in this location",
        cluster_aria: "Cluster of {{count}} notes. Activate to zoom in.",
        coincident_aria: "{{count}} notes at this exact location. Activate to view list.",
        single_aria: "Note by {{author}}: {{excerpt}}",
        audio_note: "Audio note",
        empty_note: "Untitled note"
      },
      groups: {
        label: "Group (optional)",
        placeholder: "Select or type a group...",
        optional_hint: "Organize this note into an existing or custom group.",
        clear: "Clear group",
        toggle_suggestions: "Toggle group suggestions",
        create_option: "Create group \"{{name}}\"",
        validation_too_long: "Group name must be 60 characters or fewer.",
        validation_invalid_chars: "Group name cannot contain line breaks or control characters.",
        validation_invalid: "Invalid group name.",
        filter_button: "Groups",
        filter_title: "Filter by group",
        filter_search_placeholder: "Search groups...",
        ungrouped: "Ungrouped",
        select_all: "Select all",
        clear_all: "Clear all",
        reset: "Reset",
        no_groups_yet: "No groups available yet.",
        no_matching_groups: "No groups match \"{{query}}\".",
        temporarily_unavailable: "Not in current view",
        all_active: "All",
        none_selected: "None",
        selected_count: "{{count}} active",
        empty_filtered_title: "No notes match the selected groups",
        empty_filtered_desc: "Adjust your group filters or reset them to view notes again."
      }
    }
  },
  es: {
    translation: {
      release: { title: "Novedades de Spotheon", done: "Entendido" },
      contact: {
        title: "Contacto",
        close: "Cerrar formulario de contacto",
        name: "Nombre (opcional)",
        email: "Tu correo electrónico",
        message: "Mensaje",
        send: "Enviar mensaje",
        sending: "Enviando…",
        sent: "Tu mensaje se envió.",
        invalid: "Ingresa un correo electrónico válido y un mensaje.",
        rate_limited: "Se enviaron demasiados mensajes. Intenta de nuevo más tarde.",
        error: "No se pudo enviar tu mensaje. Intenta de nuevo."
      },
      tour: {
        progress: "{{current}} de {{total}}",
        skip: "Omitir recorrido",
        next: "Siguiente",
        done: "Listo",
        welcome: { title: "Te damos la bienvenida a Spotheon", description: "Explora notas vinculadas a lugares reales y deja las tuyas. Conoce el mapa en este breve recorrido." },
        views: { title: "Explora el mapa", description: "Toca un marcador para leer su nota. Abre este menú para alternar entre el mapa y las notas cercanas." },
        location: { title: "Encuentra tu ubicación", description: "Usa este botón para centrar el mapa en tu ubicación. El navegador puede pedirte permiso." },
        groups: { title: "Filtra por grupo", description: "Usa este filtro para elegir qué grupos de notas aparecen en el mapa." },
        signIn: { title: "Inicia sesión para dejar una nota", description: "Inicia sesión con Google para poder dejar notas. Escribe tu nota, elige un punto en el mapa y confirma la ubicación." },
        create: { title: "Deja tu primera nota", description: "Toca el botón para dejar una nota, escribe el contenido y luego elige y confirma un punto en el mapa." }
      },
      nav: {
        map_view: "Vista de Mapa",
        ar_view: "Vista AR",
        qr_notes: "Notas QR",
        nearby_notes: "Notas Cercanas",
        change_view: "Cambiar Vista",
        login_prompt: "Para crear notas, debes iniciar sesión.",
        login: "Iniciar Sesión",
        logout: "Cerrar Sesión",
        hide_login_prompt: "Ocultar aviso de inicio de sesión",
        drop_note: "Dejar una Nota"
      },
      creator: {
        edit_note: "Editar Nota",
        new_note: "Nueva Nota",
        listening: "Escuchando...",
        placeholder: "¿Qué tienes en mente en este lugar?",
        speech: "Voz",
        waiting: "Esperando...",
        clear_text: "Limpiar texto",
        private: "PRIVADA",
        public: "PÚBLICA",
        live: "EN VIVO",
        dropping: "Dejando...",
        drop_note_here: "Dejar Nota Aquí",
        enable_expiration: "Establecer fecha de expiración",
        visible_until: "Visible hasta",
        expiration_helper: "La nota dejará de mostrarse públicamente después de esta fecha.",
        expiration_required: "Selecciona una fecha de expiración.",
        expiration_invalid: "Ingresa una fecha válida.",
        expiration_past: "La fecha de expiración debe ser futura.",
        expired_edit_notice: "Esta nota está vencida y oculta al público. Elige una nueva fecha futura o desactiva la expiración para volver a publicarla."
      },
      expiration: {
        expired_badge: "Vencida",
        visible_until_short: "Visible hasta",
        expired_on: "Venció el",
        no_expiration: "Sin vencimiento"
      },
      splash: {
        heading: "Se requiere clave de API de Google Maps",
        description: "Para habilitar notas AR geolocalizadas, debe agregar su clave de API de Google Maps.",
        instructions_heading: "Instrucciones de configuración:",
        step1: "Obtenga una clave de API de Google Cloud Console.",
        step2: "Abra Configuración (icono de engranaje ⚙️, arriba a la derecha).",
        step3: "Seleccione Secretos.",
        step4: "Agregue GOOGLE_MAPS_PLATFORM_KEY como nombre.",
        step5: "Pegue su clave como valor y presione Enter.",
        footer: "La aplicación se reconstruirá automáticamente una vez que se agregue la clave."
      },
      qr: {
        display: {
          title: "Código QR de la nota",
          description: "Escanee este código para ver la nota en modo AR o QR.",
          download: "Descargar",
          share_text: "¡Escanea este código para ver la nota!"
        },
        view: {
          scan_title: "Escanear código QR de la nota",
          captured_via: "Capturado vía QR",
          share_link: "Compartir enlace",
          you: "Tú",
          not_found: "No se pudo encontrar la nota. Puede ser privada, haber sido eliminada o el código QR es inválido.",
          retry: "Escanear de nuevo",
          toggle_torch: "Alternar luz"
        }
      },
      anchor: {
        title: "Notas Cercanas",
        search_placeholder: "Buscar notas o autores...",
        radius_label: "Radio de Búsqueda",
        away: "de distancia",
        audio_message: "Mensaje de Audio",
        view_on_map: "Ver en el Mapa",
        generate_qr: "Generar Código QR",
        share_link: "Compartir Enlace",
        edit_note: "Editar Nota",
        delete_note: "Borrar Nota",
        delete_confirm: "¿Estás seguro de que deseas borrar esta nota?",
        no_notes: "No se encontraron notas en esta área...",
        created_by: "Creado por",
        tab_nearby: "Cercanas",
        tab_my_notes: "Mis notas",
        no_my_notes: "Todavía no creaste notas.",
        renew_note: "Renovar"
      },
      ar: {
        heading: "Rumbo: ",
        calibrating: "Calibrando brújula...",
        edit_note: "Editar nota"
      },
      speech: {
        stop: "Dejar de escuchar",
        listen: "Escuchar nota"
      },
      comments: {
        title: "Discusión",
        reply: "Responder",
        placeholder: "Añadir una respuesta...",
        no_comments: "Aún no hay respuestas. Sé el primero en responder.",
        send: "Enviar",
        cancel: "Cancelar",
        delete: "Eliminar",
        loading: "Cargando discusión...",
        error: "Error al cargar comentarios",
        character_limit: "Límite de caracteres alcanzado"
      },
      consent: {
        banner_title: "Consentimiento de privacidad y cookies",
        banner_desc: "Utilizamos Google Analytics y cookies para medir interacciones y mejorar su experiencia de acuerdo con el modo de consentimiento de Google.",
        accept_all: "Aceptar todo",
        reject_all: "Rechazar no esenciales",
        customize: "Personalizar",
        save_preferences: "Guardar preferencias",
        preferences_title: "Preferencias de cookies y consentimiento",
        necessary_title: "Estrictamente necesarias",
        necessary_desc: "Esenciales para el funcionamiento básico como autenticación de usuario, seguridad de sesión y controles del mapa. No se pueden desactivar.",
        analytics_title: "Estadísticas y análisis (Google Analytics)",
        analytics_desc: "Permite a Google Analytics (analytics_storage) medir visitas, navegación e interacciones para mejorar Spotheon.",
        marketing_title: "Personalización y señales de consentimiento",
        marketing_desc: "Permite señales del modo de consentimiento de Google (ad_storage, ad_user_data, ad_personalization) para modelización y experiencia personalizada.",
        always_active: "Siempre activo",
        manage_cookies: "Preferencias de cookies"
      },
      cluster: {
        title: "{{count}} notas en esta ubicación",
        subtitle: "Selecciona una nota para ver su detalle completo",
        search_placeholder: "Filtrar notas en este grupo...",
        results_count: "Mostrando {{shown}} de {{total}}",
        no_results: "No hay notas que coincidan en este grupo.",
        show_more: "Mostrar {{count}} más ({{remaining}} restantes)",
        close: "Cerrar lista del grupo",
        back_to_list: "Volver a las {{count}} notas",
        list_aria: "Notas en esta ubicación",
        cluster_aria: "Grupo de {{count}} notas. Activa para acercar el mapa.",
        coincident_aria: "{{count}} notas en esta misma ubicación. Activa para ver la lista.",
        single_aria: "Nota de {{author}}: {{excerpt}}",
        audio_note: "Nota de audio",
        empty_note: "Nota sin título"
      },
      groups: {
        label: "Grupo (opcional)",
        placeholder: "Seleccionar o escribir un grupo...",
        optional_hint: "Organiza esta nota en un grupo existente o personalizado.",
        clear: "Quitar grupo",
        toggle_suggestions: "Mostrar u ocultar sugerencias de grupos",
        create_option: "Crear grupo \"{{name}}\"",
        validation_too_long: "El nombre del grupo debe tener como máximo 60 caracteres.",
        validation_invalid_chars: "El nombre del grupo no puede contener saltos de línea ni caracteres de control.",
        validation_invalid: "Nombre de grupo inválido.",
        filter_button: "Grupos",
        filter_title: "Filtrar por grupo",
        filter_search_placeholder: "Buscar grupos...",
        ungrouped: "Sin grupo",
        select_all: "Seleccionar todo",
        clear_all: "Limpiar todo",
        reset: "Restablecer",
        no_groups_yet: "Aún no hay grupos disponibles.",
        no_matching_groups: "No hay grupos que coincidan con \"{{query}}\".",
        temporarily_unavailable: "Fuera del área actual",
        all_active: "Todos",
        none_selected: "Ninguno",
        selected_count: "{{count}} activos",
        empty_filtered_title: "No hay notas que coincidan con los grupos seleccionados",
        empty_filtered_desc: "Ajusta los filtros de grupo o restablécelos para ver notas nuevamente."
      }
    }
  },
  pt: {
    translation: {
      release: { title: "Novidades do Spotheon", done: "Entendi" },
      contact: {
        title: "Contato",
        close: "Fechar formulário de contato",
        name: "Nome (opcional)",
        email: "Seu e-mail",
        message: "Mensagem",
        send: "Enviar mensagem",
        sending: "Enviando…",
        sent: "Sua mensagem foi enviada.",
        invalid: "Informe um e-mail válido e escreva uma mensagem.",
        rate_limited: "Foram enviadas muitas mensagens. Tente novamente mais tarde.",
        error: "Não foi possível enviar sua mensagem. Tente novamente."
      },
      tour: {
        progress: "{{current}} de {{total}}",
        skip: "Pular tutorial",
        next: "Avançar",
        done: "Concluir",
        welcome: { title: "Boas-vindas ao Spotheon", description: "Explore notas ligadas a lugares reais e deixe as suas. Conheça o mapa neste breve tutorial." },
        views: { title: "Explore o mapa", description: "Toque em um marcador para ler a nota. Abra este menu para alternar entre o mapa e as notas próximas." },
        location: { title: "Encontre sua localização", description: "Use este botão para centralizar o mapa na sua localização. O navegador pode pedir permissão." },
        groups: { title: "Filtre por grupo", description: "Use este filtro para escolher quais grupos de notas aparecem no mapa." },
        signIn: { title: "Entre para deixar uma nota", description: "Entre com o Google para poder deixar notas. Escreva sua nota, escolha um ponto no mapa e confirme a localização." },
        create: { title: "Deixe sua primeira nota", description: "Toque no botão para deixar uma nota, escreva o conteúdo e então escolha e confirme um ponto no mapa." }
      },
      nav: {
        map_view: "Vista de Mapa",
        ar_view: "Vista AR",
        qr_notes: "Notas QR",
        nearby_notes: "Notas Próximas",
        change_view: "Alterar Vista",
        login_prompt: "Para criar notas, você deve fazer login.",
        login: "Entrar",
        logout: "Sair",
        hide_login_prompt: "Ocultar aviso de login",
        drop_note: "Deixar uma Nota"
      },
      creator: {
        edit_note: "Editar Nota",
        new_note: "Nova Nota",
        listening: "Ouvindo...",
        placeholder: "O que você está pensando neste local?",
        speech: "Fala",
        waiting: "Aguardando...",
        clear_text: "Limpar texto",
        private: "PRIVADA",
        public: "PÚBLICA",
        live: "AO VIVO",
        dropping: "Deixando...",
        drop_note_here: "Deixar Nota Aqui",
        enable_expiration: "Definir data de expiração",
        visible_until: "Visível até",
        expiration_helper: "A nota deixará de ser exibida publicamente após esta data.",
        expiration_required: "Selecione uma data de expiração.",
        expiration_invalid: "Insira uma data válida.",
        expiration_past: "A data de expiração deve ser futura.",
        expired_edit_notice: "Esta nota está expirada e oculta do público. Escolha uma nova data futura ou desative a expiração para publicá-la novamente."
      },
      expiration: {
        expired_badge: "Expirada",
        visible_until_short: "Visível até",
        expired_on: "Expirou em",
        no_expiration: "Sem expiração"
      },
      splash: {
        heading: "Chave da API do Google Maps Necessária",
        description: "Para ativar notas de AR geolocalizadas, você precisa adicionar sua chave da API do Google Maps.",
        instructions_heading: "Instruções de Configuração:",
        step1: "Obtenha uma Chave de API no Google Cloud Console.",
        step2: "Abra as Configurações (ícone de engrenagem ⚙️, canto superior direito).",
        step3: "Selecione Secrets.",
        step4: "Adicione GOOGLE_MAPS_PLATFORM_KEY como nome.",
        step5: "Cole sua chave como valor e pressione Enter.",
        footer: "O aplicativo será reconstruído automaticamente assim que a chave for adicionada."
      },
      qr: {
        display: {
          title: "Código QR da Nota",
          description: "Escaneie este código para ver a nota no modo AR ou QR.",
          download: "Baixar",
          share_text: "Escaneie este código para ver a nota!"
        },
        view: {
          scan_title: "Escanear Código QR da Nota",
          captured_via: "Capturado via QR",
          share_link: "Compartilhar link",
          you: "Você",
          not_found: "A nota não existe, é privada ou foi excluída.",
          toggle_torch: "Alternar luz"
        }
      },
      anchor: {
        title: "Notas Próximas",
        search_placeholder: "Buscar notas ou autores...",
        radius_label: "Raio de Busca",
        away: "de distância",
        audio_message: "Mensagem de Áudio",
        view_on_map: "Ver no Mapa",
        generate_qr: "Gerar Código QR",
        share_link: "Compartilhar Link",
        edit_note: "Editar Nota",
        delete_note: "Excluir Nota",
        delete_confirm: "Tem certeza que deseja excluir esta nota?",
        no_notes: "Nenhuma nota encontrada nesta área...",
        created_by: "Criado por",
        tab_nearby: "Próximas",
        tab_my_notes: "Minhas notas",
        no_my_notes: "Você ainda não criou notas.",
        renew_note: "Renovar"
      },
      ar: {
        heading: "Rumo: ",
        calibrating: "Calibrando bússola...",
        edit_note: "Editar nota"
      },
       speech: {
        stop: "Parar de ouvir",
        listen: "Ouvir nota"
      },
      consent: {
        banner_title: "Consentimento de privacidade e cookies",
        banner_desc: "Usamos o Google Analytics e cookies para medir interações e melhorar sua experiência de acordo com o modo de consentimento do Google.",
        accept_all: "Aceitar tudo",
        reject_all: "Rejeitar não essenciais",
        customize: "Personalizar",
        save_preferences: "Salvar preferências",
        preferences_title: "Preferências de cookies e consentimento",
        necessary_title: "Estritamente necessárias",
        necessary_desc: "Essenciais para funcionalidades básicas como autenticação de usuário e segurança. Não podem ser desativados.",
        analytics_title: "Estatísticas e análises (Google Analytics)",
        analytics_desc: "Permite ao Google Analytics medir visitas e interações para melhorar o Spotheon.",
        marketing_title: "Personalização e sinais de anúncios",
        marketing_desc: "Permite sinais do modo de consentimento do Google para modelagem e personalização.",
        always_active: "Sempre ativo",
        manage_cookies: "Preferências de cookies"
      },
      cluster: {
        title: "{{count}} notas neste local",
        subtitle: "Selecione uma nota para ver os detalhes completos",
        search_placeholder: "Filtrar notas neste grupo...",
        results_count: "Mostrando {{shown}} de {{total}}",
        no_results: "Nenhuma nota correspondente neste grupo.",
        show_more: "Mostrar mais {{count}} ({{remaining}} restantes)",
        close: "Fechar lista do grupo",
        back_to_list: "Voltar às {{count}} notas",
        list_aria: "Notas neste local",
        cluster_aria: "Grupo de {{count}} notas. Ative para aproximar o mapa.",
        coincident_aria: "{{count}} notas neste mesmo local. Ative para ver a lista.",
        single_aria: "Nota de {{author}}: {{excerpt}}",
        audio_note: "Nota de áudio",
        empty_note: "Nota sem título"
      },
      groups: {
        label: "Grupo (opcional)",
        placeholder: "Selecionar ou digitar um grupo...",
        optional_hint: "Organize esta nota em um grupo existente ou personalizado.",
        clear: "Remover grupo",
        toggle_suggestions: "Mostrar ou ocultar sugestões de grupos",
        create_option: "Criar grupo \"{{name}}\"",
        validation_too_long: "O nome do grupo deve ter no máximo 60 caracteres.",
        validation_invalid_chars: "O nome do grupo não pode conter quebras de linha ou caracteres de controle.",
        validation_invalid: "Nome de grupo inválido.",
        filter_button: "Grupos",
        filter_title: "Filtrar por grupo",
        filter_search_placeholder: "Buscar grupos...",
        ungrouped: "Sem grupo",
        select_all: "Selecionar tudo",
        clear_all: "Limpar tudo",
        reset: "Redefinir",
        no_groups_yet: "Ainda não há grupos disponíveis.",
        no_matching_groups: "Nenhum grupo corresponde a \"{{query}}\".",
        temporarily_unavailable: "Fora da área atual",
        all_active: "Todos",
        none_selected: "Nenhum",
        selected_count: "{{count}} ativos",
        empty_filtered_title: "Nenhuma nota corresponde aos grupos selecionados",
        empty_filtered_desc: "Ajuste os filtros de grupo ou redefina-os para ver as notas novamente."
      }
    }
  },
  fr: {
    translation: {
      release: { title: "Les nouveautés de Spotheon", done: "Compris" },
      contact: {
        title: "Contact",
        close: "Fermer le formulaire de contact",
        name: "Nom (facultatif)",
        email: "Votre adresse e-mail",
        message: "Message",
        send: "Envoyer le message",
        sending: "Envoi en cours…",
        sent: "Votre message a été envoyé.",
        invalid: "Saisissez une adresse e-mail valide et un message.",
        rate_limited: "Trop de messages ont été envoyés. Réessayez plus tard.",
        error: "L’envoi de votre message a échoué. Réessayez."
      },
      tour: {
        progress: "{{current}} sur {{total}}",
        skip: "Passer la visite",
        next: "Suivant",
        done: "Terminer",
        welcome: { title: "Bienvenue sur Spotheon", description: "Explorez les notes liées à des lieux réels et laissez les vôtres. Découvrez la carte en quelques étapes." },
        views: { title: "Explorez la carte", description: "Touchez un repère pour lire sa note. Ouvrez ce menu pour passer de la carte aux notes à proximité." },
        location: { title: "Trouvez votre position", description: "Utilisez ce bouton pour centrer la carte sur votre position. Votre navigateur peut vous demander l’autorisation." },
        groups: { title: "Filtrez par groupe", description: "Utilisez ce filtre pour choisir les groupes de notes qui s’affichent sur la carte." },
        signIn: { title: "Connectez-vous pour laisser une note", description: "Connectez-vous avec Google pour pouvoir laisser des notes. Rédigez votre note, choisissez un point sur la carte et confirmez l’emplacement." },
        create: { title: "Laissez votre première note", description: "Touchez le bouton pour laisser une note, rédigez-la, puis choisissez et confirmez un point sur la carte." }
      },
      nav: {
        map_view: "Vue Carte",
        ar_view: "Vue RA",
        qr_notes: "Notes QR",
        nearby_notes: "Notes à Proximité",
        change_view: "Changer de Vue",
        login_prompt: "Pour créer des notes, vous devez vous connecter.",
        login: "Connexion",
        logout: "Déconnexion",
        hide_login_prompt: "Masquer la bannière de connexion",
        drop_note: "Déposer une Note"
      },
      creator: {
        edit_note: "Modifier la Note",
        new_note: "Nouvelle Note",
        listening: "Écoute...",
        placeholder: "Qu'avez-vous en tête à cet endroit ?",
        speech: "Parole",
        waiting: "En attente...",
        clear_text: "Effacer le texte",
        private: "PRIVÉ",
        public: "PUBLIC",
        live: "EN DIRECT",
        dropping: "Dépose...",
        drop_note_here: "Déposer la Note Ici",
        enable_expiration: "Définir une date d'expiration",
        visible_until: "Visible jusqu'au",
        expiration_helper: "La note ne sera plus affichée publiquement après cette date.",
        expiration_required: "Veuillez sélectionner une date d'expiration.",
        expiration_invalid: "Veuillez saisir une date valide.",
        expiration_past: "La date d'expiration doit être future.",
        expired_edit_notice: "Cette note est expirée et masquée du public. Choisissez une nouvelle date future ou désactivez l'expiration pour la republier."
      },
      expiration: {
        expired_badge: "Expirée",
        visible_until_short: "Visible jusqu'au",
        expired_on: "Expirée le",
        no_expiration: "Sans expiration"
      },
      splash: {
        heading: "Clé API Google Maps Requise",
        description: "Pour activer les notes RA géolocalisées, vous devez ajouter votre clé API Google Maps.",
        instructions_heading: "Instructions d'Installation :",
        step1: "Obtenez une clé API sur la Google Cloud Console.",
        step2: "Ouvrez les Paramètres (icône d'engrenage ⚙️, en haut à droite).",
        step3: "Sélectionnez Secrets.",
        step4: "Ajoutez GOOGLE_MAPS_PLATFORM_KEY comme nom.",
        step5: "Collez votre clé comme valeur et appuyez sur Entrée.",
        footer: "L'application se reconstruira automatiquement une fois la clé ajoutée."
      },
      qr: {
        display: {
          title: "Code QR de la Note",
          description: "Scannez ce code pour voir la note en mode RA ou QR.",
          download: "Télécharger",
          share_text: "Scannez ce code pour voir la note !"
        },
        view: {
          scan_title: "Scanner le Code QR de la Note",
          captured_via: "Capturé via QR",
          share_link: "Partager le lien",
          you: "Vous",
          not_found: "La note n'existe pas, est privée ou a été supprimée.",
          toggle_torch: "Allumer/Éteindre la lumière"
        }
      },
      anchor: {
        title: "Notes à Proximité",
        search_placeholder: "Rechercher des notes ou des auteurs...",
        radius_label: "Rayon de Recherche",
        away: "de distance",
        audio_message: "Message Audio",
        view_on_map: "Voir sur la Carte",
        generate_qr: "Générer le Code QR",
        share_link: "Partager le Lien",
        edit_note: "Modifier la Note",
        delete_note: "Supprimer la Note",
        delete_confirm: "Êtes-vous sûr de vouloir supprimer cette note ?",
        no_notes: "Aucune note trouvée dans cette zone...",
        created_by: "Créé par",
        tab_nearby: "À proximité",
        tab_my_notes: "Mes notes",
        no_my_notes: "Vous n'avez pas encore créé de notes.",
        renew_note: "Renouveler"
      },
      ar: {
        heading: "Direction: ",
        calibrating: "Calibrage de la boussole...",
        edit_note: "Modifier la note"
      },
      speech: {
        stop: "Arrêter l'écoute",
        listen: "Écouter la note"
      },
      consent: {
        banner_title: "Consentement à la confidentialité et aux cookies",
        banner_desc: "Nous utilisons Google Analytics et des cookies pour mesurer les interactions et améliorer votre expérience conformément au mode de consentement de Google.",
        accept_all: "Tout accepter",
        reject_all: "Refuser non essentiels",
        customize: "Personnaliser",
        save_preferences: "Enregistrer les préférences",
        preferences_title: "Préférences de cookies et consentement",
        necessary_title: "Strictement nécessaires",
        necessary_desc: "Essentiels pour les fonctionnalités de base telles que l'authentification et la sécurité. Ne peuvent pas être désactivés.",
        analytics_title: "Statistiques et analyses (Google Analytics)",
        analytics_desc: "Permet à Google Analytics de mesurer les visites et les interactions pour améliorer Spotheon.",
        marketing_title: "Personnalisation et signaux publicitaires",
        marketing_desc: "Permet les signaux du mode de consentement de Google pour la modélisation et la personnalisation.",
        always_active: "Toujours actif",
        manage_cookies: "Préférences de cookies"
      },
      cluster: {
        title: "{{count}} notes à cet endroit",
        subtitle: "Sélectionnez une note pour afficher tous ses détails",
        search_placeholder: "Filtrer les notes de ce groupe...",
        results_count: "Affichage de {{shown}} sur {{total}}",
        no_results: "Aucune note correspondante dans ce groupe.",
        show_more: "Afficher {{count}} de plus ({{remaining}} restantes)",
        close: "Fermer la liste du groupe",
        back_to_list: "Retour aux {{count}} notes",
        list_aria: "Notes à cet endroit",
        cluster_aria: "Groupe de {{count}} notes. Activez pour zoomer.",
        coincident_aria: "{{count}} notes à cet endroit exact. Activez pour voir la liste.",
        single_aria: "Note de {{author}} : {{excerpt}}",
        audio_note: "Note audio",
        empty_note: "Note sans titre"
      },
      groups: {
        label: "Groupe (optionnel)",
        placeholder: "Sélectionner ou saisir un groupe...",
        optional_hint: "Organisez cette note dans un groupe existant ou personnalisé.",
        clear: "Effacer le groupe",
        toggle_suggestions: "Afficher ou masquer les suggestions de groupes",
        create_option: "Créer le groupe « {{name}} »",
        validation_too_long: "Le nom du groupe doit contenir 60 caractères maximum.",
        validation_invalid_chars: "Le nom du groupe ne peut pas contenir de sauts de ligne ni de caractères de contrôle.",
        validation_invalid: "Nom de groupe invalide.",
        filter_button: "Groupes",
        filter_title: "Filtrer par groupe",
        filter_search_placeholder: "Rechercher des groupes...",
        ungrouped: "Sans groupe",
        select_all: "Tout sélectionner",
        clear_all: "Tout effacer",
        reset: "Réinitialiser",
        no_groups_yet: "Aucun groupe disponible pour le moment.",
        no_matching_groups: "Aucun groupe ne correspond à « {{query}} ».",
        temporarily_unavailable: "Absent de la vue actuelle",
        all_active: "Tous",
        none_selected: "Aucun",
        selected_count: "{{count}} actifs",
        empty_filtered_title: "Aucune note ne correspond aux groupes sélectionnés",
        empty_filtered_desc: "Ajustez les filtres de groupe ou réinitialisez-les pour afficher les notes."
      }
    }
  }
};

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: 'en',
    interpolation: {
      escapeValue: false
    },
    detection: {
      order: ['navigator'],
      caches: []
    }
  });

export default i18n;
