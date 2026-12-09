export const NO_EMOJI_FILTER_KEY = '__none__';

export type SupportedLocale = 'en' | 'es' | 'pt' | 'fr';

export type EmojiCategoryId =
  | 'all'
  | 'jobs'
  | 'food'
  | 'shopping'
  | 'transport'
  | 'tech'
  | 'services'
  | 'health'
  | 'education'
  | 'entertainment'
  | 'sports'
  | 'places'
  | 'construction'
  | 'finance'
  | 'announcements'
  | 'community'
  | 'nature'
  | 'other';

export interface EmojiCategoryDefinition {
  id: EmojiCategoryId;
  labels: Record<SupportedLocale, string>;
  searchKeywords: string[];
  priority: number;
}

export interface EmojiCatalogEntry {
  emoji: string;
  labels: Record<SupportedLocale, string>;
  categories: Exclude<EmojiCategoryId, 'all'>[];
  keywords: string[];
  priority: number;
}

export const EMOJI_CATEGORIES: ReadonlyArray<EmojiCategoryDefinition> = [
  {
    id: 'all',
    labels: { en: 'All', es: 'Todos', pt: 'Todos', fr: 'Tous' },
    searchKeywords: [],
    priority: 0,
  },
  {
    id: 'jobs',
    labels: { en: 'Jobs', es: 'Empleos', pt: 'Empregos', fr: 'Emplois' },
    searchKeywords: [
      'job', 'jobs', 'work', 'career', 'profession', 'professions', 'occupation', 'hiring',
      'empleo', 'empleos', 'trabajo', 'profesion', 'profesiones', 'oficio', 'laboral',
      'emprego', 'empregos', 'trabalho', 'profissao', 'carreira',
      'emploi', 'emplois', 'travail', 'metier', 'carriere',
    ],
    priority: 1,
  },
  {
    id: 'food',
    labels: { en: 'Food', es: 'Comida', pt: 'Comida', fr: 'Restauration' },
    searchKeywords: [
      'food', 'gastronomy', 'dining', 'eat', 'drink', 'restaurant', 'cafe', 'bakery', 'meal',
      'comida', 'gastronomia', 'restaurante', 'cocina', 'alimento', 'bebida', 'gourmet',
      'comida', 'gastronomia', 'alimentacao', 'restaurante', 'culinaria', 'bebida',
      'nourriture', 'gastronomie', 'cuisine', 'restaurant', 'alimentation', 'repas',
    ],
    priority: 2,
  },
  {
    id: 'shopping',
    labels: { en: 'Shopping', es: 'Compras', pt: 'Compras', fr: 'Achats' },
    searchKeywords: [
      'shopping', 'commerce', 'store', 'shop', 'retail', 'buy', 'market', 'mall', 'sale',
      'compras', 'comercio', 'tienda', 'mercado', 'venta', 'negocio',
      'compras', 'comercio', 'loja', 'mercado', 'venda',
      'achats', 'commerce', 'magasin', 'boutique', 'marche', 'vente',
    ],
    priority: 3,
  },
  {
    id: 'transport',
    labels: { en: 'Transport', es: 'Transporte', pt: 'Transporte', fr: 'Transport' },
    searchKeywords: [
      'transport', 'transportation', 'mobility', 'transit', 'traffic', 'vehicle', 'commute', 'travel',
      'transporte', 'movilidad', 'transito', 'vehiculo', 'viaje', 'traslado',
      'transporte', 'mobilidade', 'transito', 'veiculo', 'viagem',
      'transport', 'mobilite', 'circulation', 'vehicule', 'trajet', 'voyage',
    ],
    priority: 4,
  },
  {
    id: 'tech',
    labels: { en: 'Technology', es: 'Tecnología', pt: 'Tecnologia', fr: 'Technologie' },
    searchKeywords: [
      'tech', 'technology', 'software', 'digital', 'it', 'computer', 'computing', 'cyber',
      'tecnologia', 'informatica', 'software', 'computacion', 'sistema',
      'tecnologia', 'informatica', 'software', 'computacao', 'digital',
      'technologie', 'informatique', 'logiciel', 'numerique',
    ],
    priority: 5,
  },
  {
    id: 'services',
    labels: { en: 'Services', es: 'Servicios', pt: 'Serviços', fr: 'Services' },
    searchKeywords: [
      'service', 'services', 'support', 'maintenance', 'repair', 'cleaning', 'help', 'utility',
      'servicio', 'servicios', 'soporte', 'mantenimiento', 'reparacion', 'limpieza', 'asistencia',
      'servico', 'servicos', 'suporte', 'manutencao', 'reparo', 'limpeza',
      'service', 'services', 'support', 'entretien', 'reparation', 'nettoyage',
    ],
    priority: 6,
  },
  {
    id: 'health',
    labels: { en: 'Health', es: 'Salud', pt: 'Saúde', fr: 'Santé' },
    searchKeywords: [
      'health', 'healthcare', 'medical', 'medicine', 'wellness', 'clinic', 'hospital', 'care',
      'salud', 'medico', 'medicina', 'clinica', 'sanidad', 'bienestar',
      'saude', 'medico', 'medicina', 'clinica', 'bem-estar',
      'sante', 'medical', 'medecine', 'clinique', 'soins',
    ],
    priority: 7,
  },
  {
    id: 'education',
    labels: { en: 'Education', es: 'Educación', pt: 'Educação', fr: 'Éducation' },
    searchKeywords: [
      'education', 'edu', 'study', 'school', 'learning', 'academic', 'university', 'training',
      'educacion', 'estudio', 'escuela', 'aprendizaje', 'universidad', 'curso', 'formacion',
      'educacao', 'estudo', 'escola', 'aprendizado', 'universidade', 'curso',
      'education', 'etude', 'ecole', 'apprentissage', 'universite', 'formation',
    ],
    priority: 8,
  },
  {
    id: 'entertainment',
    labels: { en: 'Culture', es: 'Cultura', pt: 'Cultura', fr: 'Culture' },
    searchKeywords: [
      'entertainment', 'culture', 'art', 'music', 'show', 'event', 'festival', 'leisure',
      'entretenimiento', 'cultura', 'arte', 'musica', 'espectaculo', 'evento', 'ocio',
      'entretenimento', 'cultura', 'arte', 'musica', 'espetaculo', 'evento', 'lazer',
      'divertissement', 'culture', 'art', 'musique', 'spectacle', 'evenement', 'loisirs',
    ],
    priority: 9,
  },
  {
    id: 'sports',
    labels: { en: 'Sports', es: 'Deportes', pt: 'Esportes', fr: 'Sports' },
    searchKeywords: [
      'sport', 'sports', 'recreation', 'fitness', 'exercise', 'outdoor', 'active', 'gym',
      'deporte', 'deportes', 'recreacion', 'ejercicio', 'actividad', 'gimnasio',
      'esporte', 'esportes', 'recreacao', 'exercicio', 'academia',
      'sport', 'sports', 'loisir', 'exercice', 'plein air',
    ],
    priority: 10,
  },
  {
    id: 'places',
    labels: { en: 'Places', es: 'Lugares', pt: 'Lugares', fr: 'Lieux' },
    searchKeywords: [
      'place', 'places', 'location', 'infrastructure', 'building', 'landmark', 'spot', 'area',
      'lugar', 'lugares', 'ubicacion', 'infraestructura', 'edificio', 'punto', 'zona',
      'lugar', 'lugares', 'localizacao', 'infraestrutura', 'predio', 'ponto',
      'lieu', 'lieux', 'endroit', 'infrastructure', 'batiment', 'emplacement',
    ],
    priority: 11,
  },
  {
    id: 'construction',
    labels: { en: 'Construction', es: 'Construcción', pt: 'Construção', fr: 'Construction' },
    searchKeywords: [
      'construction', 'industry', 'industrial', 'building', 'engineering', 'hardware', 'tools',
      'construccion', 'industria', 'obra', 'ingenieria', 'herramientas', 'fabrica',
      'construcao', 'industria', 'obra', 'engenharia', 'ferramentas',
      'construction', 'industrie', 'chantier', 'ingenierie', 'outils',
    ],
    priority: 12,
  },
  {
    id: 'finance',
    labels: { en: 'Finance', es: 'Finanzas', pt: 'Finanças', fr: 'Finances' },
    searchKeywords: [
      'finance', 'financial', 'money', 'banking', 'accounting', 'payment', 'economy', 'investment',
      'finanzas', 'financiero', 'dinero', 'banca', 'contabilidad', 'pago', 'economia',
      'financas', 'financeiro', 'dinheiro', 'banco', 'contabilidade', 'pagamento',
      'finances', 'financier', 'argent', 'banque', 'comptabilite', 'paiement',
    ],
    priority: 13,
  },
  {
    id: 'announcements',
    labels: { en: 'Alerts', es: 'Avisos', pt: 'Avisos', fr: 'Annonces' },
    searchKeywords: [
      'announcement', 'announcements', 'alert', 'notice', 'news', 'warning', 'info', 'highlight',
      'aviso', 'avisos', 'anuncio', 'alerta', 'noticia', 'advertencia', 'informacion',
      'aviso', 'avisos', 'anuncio', 'alerta', 'noticia', 'atencao', 'informacao',
      'annonce', 'annonces', 'alerte', 'avis', 'nouvelle', 'avertissement', 'info',
    ],
    priority: 14,
  },
  {
    id: 'community',
    labels: { en: 'Community', es: 'Comunidad', pt: 'Comunidade', fr: 'Communauté' },
    searchKeywords: [
      'community', 'social', 'people', 'neighborhood', 'group', 'charity', 'support', 'accessibility',
      'comunidad', 'social', 'gente', 'barrio', 'vecinos', 'grupo', 'apoyo', 'accesibilidad',
      'comunidade', 'social', 'pessoas', 'bairro', 'vizinhos', 'grupo', 'acessibilidade',
      'communaute', 'social', 'personnes', 'quartier', 'groupe', 'entraide', 'accessibilite',
    ],
    priority: 15,
  },
  {
    id: 'nature',
    labels: { en: 'Nature', es: 'Naturaleza', pt: 'Natureza', fr: 'Nature' },
    searchKeywords: [
      'nature', 'environment', 'eco', 'green', 'park', 'weather', 'animal', 'outdoors',
      'naturaleza', 'ambiente', 'ecologia', 'parque', 'clima', 'animal', 'aire libre',
      'natureza', 'meio ambiente', 'ecologia', 'parque', 'clima', 'animal',
      'nature', 'environnement', 'ecologie', 'parc', 'meteo', 'animal',
    ],
    priority: 16,
  },
  {
    id: 'other',
    labels: { en: 'Other', es: 'Otros', pt: 'Outros', fr: 'Autres' },
    searchKeywords: [
      'other', 'misc', 'miscellaneous', 'symbol', 'emoji', 'mood', 'feeling',
      'otros', 'varios', 'simbolo', 'emocion',
      'outros', 'diversos', 'simbolo', 'emocao',
      'autres', 'divers', 'symbole', 'emotion',
    ],
    priority: 17,
  },
];

const CATEGORY_MAP = new Map<EmojiCategoryId, EmojiCategoryDefinition>(
  EMOJI_CATEGORIES.map((c) => [c.id, c])
);

type RawEntry = [
  emoji: string,
  en: string,
  es: string,
  pt: string,
  fr: string,
  categories: Exclude<EmojiCategoryId, 'all'>[],
  keywords: string[],
];

const RAW_CATALOG: RawEntry[] = [
  // Core high-utility Spotheon pins & semantic search essentials
  ['📍', 'Location pin', 'Ubicación', 'Localização', 'Épingle', ['places', 'announcements'], ['pin', 'marker', 'spot', 'map', 'here', 'place', 'marcador', 'punto', 'lugar', 'gps']],
  ['💼', 'Work & jobs', 'Trabajo', 'Trabalho', 'Travail', ['jobs', 'finance', 'services'], ['briefcase', 'business', 'biz', 'office', 'career', 'hr', 'rrhh', 'empresa', 'oficina', 'negocio', 'trabajo', 'empleo']],
  ['💻', 'Software & laptop', 'Computadora', 'Computador', 'Ordinateur', ['tech', 'jobs', 'education'], ['laptop', 'computer', 'pc', 'software', 'programador', 'programming', 'developer', 'dev', 'coder', 'code', 'coding', 'it', 'web', 'desarrollador', 'sistema', 'informatica']],
  ['🖥️', 'Desktop & dev', 'Escritorio PC', 'Desktop', 'Ordinateur fixe', ['tech', 'jobs'], ['desktop', 'monitor', 'screen', 'software', 'programador', 'developer', 'dev', 'workstation', 'pc', 'computadora', 'pantalla', 'codigo']],
  ['⚛️', 'Science & React', 'Átomo y dev', 'Átomo e dev', 'Atome et dev', ['tech', 'education'], ['atom', 'react', 'software', 'programador', 'developer', 'dev', 'frontend', 'javascript', 'js', 'ts', 'science', 'physics', 'ciencia', 'fisica', 'tecnologia']],
  ['🤖', 'AI & automation', 'IA y robot', 'IA e robô', 'IA et robot', ['tech', 'jobs'], ['robot', 'ai', 'ia', 'artificial intelligence', 'bot', 'automation', 'software', 'machine learning', 'ml', 'tech', 'programador', 'inteligencia artificial']],
  ['🛒', 'Shopping cart', 'Carrito', 'Carrinho', 'Chariot', ['shopping', 'food'], ['cart', 'supermarket', 'grocery', 'groceries', 'market', 'buy', 'retail', 'supermercado', 'compras', 'tienda', 'almacen']],
  ['🛍️', 'Shopping bags', 'Compras', 'Compras', 'Boutiques', ['shopping'], ['shop', 'shopping', 'mall', 'store', 'fashion', 'boutique', 'retail', 'bag', 'compras', 'tienda', 'moda', 'centro comercial']],
  ['💳', 'Card & payments', 'Tarjeta', 'Cartão', 'Carte bancaire', ['finance', 'shopping'], ['credit card', 'debit', 'payment', 'pay', 'finance', 'bank', 'pos', 'checkout', 'tarjeta', 'pago', 'banco', 'finanzas']],
  ['📦', 'Delivery & parcel', 'Paquete', 'Pacote', 'Colis', ['services', 'shopping', 'transport'], ['package', 'parcel', 'delivery', 'shipping', 'courier', 'logistics', 'box', 'envio', 'entrega', 'paqueteria', 'correo']],
  ['🍽️', 'Dining & food', 'Restaurante', 'Restaurante', 'Restaurant', ['food', 'places'], ['restaurant', 'dining', 'resto', 'food', 'gastronomia', 'gastronomy', 'meal', 'lunch', 'dinner', 'eat', 'menu', 'almuerzo', 'cena', 'plato']],
  ['🍕', 'Pizza & pizzeria', 'Pizza', 'Pizza', 'Pizza', ['food'], ['pizza', 'pizzeria', 'food', 'gastronomia', 'gastronomy', 'italian', 'fast food', 'slice', 'comida', 'italiana', 'delivery']],
  ['🍳', 'Cooking & kitchen', 'Cocina', 'Cozinha', 'Cuisine', ['food', 'jobs'], ['cooking', 'cook', 'chef', 'kitchen', 'breakfast', 'brunch', 'food', 'gastronomia', 'gastronomy', 'cocina', 'cocinero', 'desayuno', 'sarten']],
  ['🥐', 'Bakery & pastry', 'Panadería', 'Padaria', 'Boulangerie', ['food', 'shopping'], ['croissant', 'bakery', 'pastry', 'bread', 'cafe', 'breakfast', 'food', 'gastronomia', 'panaderia', 'confiteria', 'medialuna', 'pan']],
  ['☕', 'Coffee & café', 'Café', 'Café', 'Café', ['food', 'places'], ['coffee', 'cafe', 'espresso', 'tea', 'bakery', 'coworking', 'breakfast', 'food', 'gastronomia', 'cafeteria', 'merienda', 'desayuno']],
  ['🍔', 'Burgers & fast food', 'Hamburguesa', 'Hambúrguer', 'Burger', ['food'], ['burger', 'hamburger', 'fast food', 'food', 'gastronomia', 'grill', 'comida rapida', 'hamburguesa']],
  ['🍺', 'Bar & drinks', 'Bar y cerveza', 'Bar e cerveja', 'Bar et bière', ['food', 'entertainment'], ['beer', 'bar', 'pub', 'drinks', 'nightlife', 'brewery', 'cerveza', 'cerveceria', 'tragos']],
  ['🔧', 'Repair & wrench', 'Reparación', 'Reparo', 'Réparation', ['services', 'construction', 'jobs'], ['wrench', 'repair', 'fix', 'mechanic', 'plumber', 'plumbing', 'maintenance', 'construction', 'taller', 'mecanico', 'plomero', 'arreglo', 'mantenimiento']],
  ['🛠️', 'Tools & handyman', 'Herramientas', 'Ferramentas', 'Outils', ['construction', 'services', 'jobs'], ['tools', 'handyman', 'repair', 'construction', 'diy', 'carpenter', 'workshop', 'herramientas', 'construccion', 'obra', 'tecnico', 'mantenimiento']],
  ['🏗️', 'Construction', 'Construcción', 'Construção', 'Chantier', ['construction', 'places', 'jobs'], ['construction', 'crane', 'building', 'site', 'architecture', 'civil', 'obra', 'edificio', 'arquitectura', 'ingenieria', 'construccion']],
  ['⚙️', 'Settings & engineering', 'Ingeniería', 'Engenharia', 'Ingénierie', ['tech', 'construction', 'services'], ['gear', 'settings', 'config', 'engineering', 'machinery', 'automation', 'mecanica', 'ajustes', 'sistema']],
  ['🧹', 'Cleaning service', 'Limpieza', 'Limpeza', 'Nettoyage', ['services', 'jobs'], ['clean', 'cleaning', 'housekeeping', 'maid', 'janitor', 'laundry', 'limpieza', 'aseo', 'hogar', 'servicio domestico']],
  ['🎨', 'Art & design', 'Arte y diseño', 'Arte e design', 'Art et design', ['entertainment', 'jobs', 'tech'], ['art', 'design', 'ui', 'ux', 'graphic', 'creative', 'studio', 'painting', 'museo', 'diseno', 'arte', 'pintura', 'creatividad']],
  ['🚕', 'Taxi & rideshare', 'Taxi', 'Táxi', 'Taxi', ['transport', 'services'], ['taxi', 'cab', 'uber', 'rideshare', 'transport', 'driver', 'commute', 'remis', 'chofer', 'transporte']],
  ['🚚', 'Truck & moving', 'Camión', 'Caminhão', 'Camion', ['transport', 'services', 'construction'], ['truck', 'delivery', 'moving', 'freight', 'logistics', 'cargo', 'transport', 'flete', 'mudanza', 'envio', 'transporte']],
  ['🚌', 'Bus & transit', 'Ómnibus', 'Ônibus', 'Bus', ['transport', 'places'], ['bus', 'transit', 'public transport', 'shuttle', 'stop', 'station', 'transport', 'colectivo', 'autobus', 'parada', 'terminal']],
  ['🚗', 'Car & parking', 'Auto', 'Carro', 'Voiture', ['transport'], ['car', 'auto', 'drive', 'parking', 'rental', 'transport', 'vehiculo', 'coche', 'estacionamiento']],
  ['🚲', 'Bicycle & cycling', 'Bicicleta', 'Bicicleta', 'Vélo', ['transport', 'sports'], ['bike', 'bicycle', 'cycling', 'delivery', 'eco', 'transport', 'bici', 'ciclovia', 'ciclismo']],
  ['🏥', 'Hospital & clinic', 'Hospital', 'Hospital', 'Hôpital', ['health', 'places'], ['hospital', 'clinic', 'medical', 'healthcare', 'emergency', 'doctor', 'med', 'clinica', 'salud', 'emergencia', 'sanatorio']],
  ['🩺', 'Doctor & healthcare', 'Médico', 'Médico', 'Médecin', ['health', 'jobs'], ['doctor', 'doc', 'stethoscope', 'healthcare', 'medical', 'physician', 'nurse', 'clinic', 'med', 'salud', 'medico', 'consulta', 'enfermeria']],
  ['💊', 'Pharmacy & medicine', 'Farmacia', 'Farmácia', 'Pharmacie', ['health', 'shopping'], ['pill', 'pharmacy', 'medicine', 'drugstore', 'healthcare', 'med', 'farmacia', 'medicamento', 'remedio', 'salud']],
  ['🧮', 'Accounting & math', 'Contabilidad', 'Contabilidade', 'Comptabilité', ['finance', 'education', 'jobs'], ['abacus', 'accounting', 'finance', 'math', 'tax', 'bookkeeping', 'calculator', 'contabilidad', 'contador', 'impuestos', 'calculo', 'finanzas']],
  ['📊', 'Analytics & finance', 'Estadísticas', 'Estatísticas', 'Statistiques', ['finance', 'tech', 'jobs'], ['chart', 'analytics', 'data', 'finance', 'business', 'report', 'kpi', 'bi', 'datos', 'finanzas', 'grafico', 'negocio']],
  ['💰', 'Money & wealth', 'Dinero', 'Dinheiro', 'Argent', ['finance', 'shopping'], ['money', 'cash', 'finance', 'price', 'salary', 'income', 'investment', 'dinero', 'efectivo', 'salario', 'finanzas', 'precio']],
  ['🏦', 'Bank & ATM', 'Banco', 'Banco', 'Banque', ['finance', 'places'], ['bank', 'banking', 'finance', 'branch', 'loan', 'mortgage', 'cajero', 'banco', 'finanzas', 'credito']],
  ['🎓', 'Education & courses', 'Educación', 'Educação', 'Éducation', ['education', 'places'], ['graduation', 'university', 'college', 'school', 'degree', 'edu', 'study', 'course', 'universidad', 'facultad', 'estudio', 'titulo', 'clases']],
  ['📚', 'Books & library', 'Libros', 'Livros', 'Livres', ['education', 'entertainment', 'shopping'], ['books', 'library', 'bookstore', 'reading', 'study', 'edu', 'biblioteca', 'libreria', 'lectura', 'estudio']],
  ['📝', 'Notes & writing', 'Notas', 'Notas', 'Notes', ['education', 'announcements', 'other'], ['note', 'memo', 'write', 'text', 'document', 'list', 'form', 'nota', 'apunte', 'texto', 'formulario']],
  ['🎭', 'Theater & arts', 'Teatro', 'Teatro', 'Théâtre', ['entertainment', 'places'], ['theater', 'theatre', 'drama', 'stage', 'culture', 'show', 'teatro', 'cultura', 'obra', 'espectaculo']],
  ['🎵', 'Music & concerts', 'Música', 'Música', 'Musique', ['entertainment'], ['music', 'concert', 'song', 'live', 'band', 'audio', 'musica', 'concierto', 'recital', 'sonido']],
  ['🏛️', 'Museum & civic', 'Museo y cultura', 'Museu e cultura', 'Musée et culture', ['places', 'entertainment'], ['museum', 'monument', 'government', 'heritage', 'culture', 'historic', 'museo', 'patrimonio', 'monumento', 'centro cultural']],
  ['🏖️', 'Beach & coast', 'Playa', 'Praia', 'Plage', ['nature', 'places', 'sports'], ['beach', 'coast', 'sea', 'sand', 'summer', 'vacation', 'playa', 'rambla', 'costa', 'verano']],
  ['🏟️', 'Stadium & arena', 'Estadio', 'Estádio', 'Stade', ['sports', 'places', 'entertainment'], ['stadium', 'arena', 'match', 'concert', 'sports', 'estadio', 'cancha', 'partido', 'deporte']],
  ['🌳', 'Park & trees', 'Parque', 'Parque', 'Parc', ['nature', 'places'], ['tree', 'park', 'garden', 'forest', 'green', 'eco', 'plaza', 'parque', 'arbol', 'naturaleza', 'jardin']],
  ['🏠', 'Home & housing', 'Hogar', 'Casa', 'Maison', ['places', 'community'], ['home', 'house', 'housing', 'rent', 'real estate', 'apartment', 'casa', 'hogar', 'alquiler', 'inmueble', 'vivienda']],
  ['🏢', 'Office & building', 'Edificio', 'Edifício', 'Immeuble', ['places', 'jobs'], ['building', 'office', 'corporate', 'coworking', 'company', 'edificio', 'oficina', 'empresa', 'torre']],
  ['🗺️', 'Map & guide', 'Mapa', 'Mapa', 'Carte', ['places', 'transport'], ['map', 'guide', 'tourism', 'route', 'directions', 'mapa', 'guia', 'turismo', 'ruta']],
  ['📸', 'Photo & camera', 'Fotografía', 'Fotografia', 'Photographie', ['entertainment', 'jobs', 'services'], ['photo', 'camera', 'photography', 'media', 'studio', 'foto', 'camara', 'fotografia', 'retrato']],
  ['🎉', 'Events & party', 'Eventos', 'Eventos', 'Événements', ['entertainment', 'community', 'announcements'], ['party', 'event', 'celebration', 'festival', 'birthday', 'fiesta', 'evento', 'celebracion', 'cumpleanos']],
  ['🔥', 'Trending & hot', 'Destacado', 'Em alta', 'Tendance', ['announcements'], ['fire', 'hot', 'trending', 'popular', 'urgent', 'promo', 'oferta', 'destacado', 'popular']],
  ['💡', 'Ideas & tips', 'Ideas y tips', 'Ideias e dicas', 'Idées et astuces', ['announcements', 'education', 'tech'], ['idea', 'tip', 'lightbulb', 'innovation', 'advice', 'energy', 'consejo', 'innovacion', 'electricidad']],
  ['💬', 'Chat & discussion', 'Debate', 'Discussão', 'Discussion', ['community', 'announcements'], ['chat', 'comment', 'message', 'forum', 'community', 'talk', 'comentario', 'mensaje', 'charla', 'foro']],
  ['⭐', 'Featured & top', 'Favorito', 'Destaque', 'Favori', ['announcements'], ['star', 'favorite', 'top', 'rating', 'review', 'featured', 'estrella', 'favorito', 'calificacion', 'resena']],
  ['✨', 'New & special', 'Novedad', 'Novidade', 'Nouveauté', ['announcements', 'entertainment'], ['sparkles', 'new', 'magic', 'clean', 'special', 'nuevo', 'especial', 'brillo']],
  ['🌈', 'Pride & rainbow', 'Diversidad', 'Diversidade', 'Diversité', ['community', 'nature'], ['rainbow', 'pride', 'lgbt', 'inclusion', 'diversity', 'arcoiris', 'diversidad', 'inclusion']],
  ['☀️', 'Sunny & weather', 'Soleado', 'Ensolarado', 'Ensoleillé', ['nature'], ['sun', 'sunny', 'weather', 'day', 'warm', 'sol', 'clima', 'dia', 'calor']],
  ['🌙', 'Night & evening', 'Noche', 'Noite', 'Nuit', ['nature', 'entertainment'], ['moon', 'night', 'evening', 'late', '24h', 'noche', 'nocturno', 'luna']],
  ['☁️', 'Cloud & sky', 'Nube', 'Nuvem', 'Nuage', ['nature', 'tech'], ['cloud', 'weather', 'sky', 'hosting', 'nube', 'clima', 'cielo']],
  ['❄️', 'Cold & AC', 'Frío y clima', 'Frio e clima', 'Froid et clim', ['nature', 'services'], ['snow', 'cold', 'ice', 'winter', 'ac', 'hvac', 'refrigeration', 'frio', 'nieve', 'aire acondicionado', 'refrigeracion']],
  ['⚡', 'Electric & energy', 'Electricidad', 'Eletricidade', 'Électricité', ['construction', 'services', 'tech'], ['electric', 'electricity', 'power', 'ev', 'charging', 'energy', 'electricista', 'energia', 'carga', 'voltaje']],
  ['👣', 'Walking & tours', 'Caminata', 'Caminhada', 'Marche', ['sports', 'places'], ['walk', 'walking', 'tour', 'trail', 'pedestrian', 'steps', 'caminata', 'paseo', 'sendero', 'peatonal']],
  ['🎒', 'Travel & school', 'Mochila', 'Mochila', 'Sac à dos', ['education', 'sports', 'transport'], ['backpack', 'travel', 'hiking', 'school', 'student', 'bag', 'mochila', 'viaje', 'estudiante', 'excursion']],
  ['🧗', 'Climbing & adventure', 'Escalada', 'Escalada', 'Escalade', ['sports'], ['climbing', 'adventure', 'sport', 'boulder', 'outdoor', 'escalada', 'aventura', 'deporte']],
  ['🐕', 'Dogs & pets', 'Perros', 'Cães', 'Chiens', ['nature', 'community', 'services'], ['dog', 'pet', 'vet', 'veterinary', 'grooming', 'walk', 'perro', 'mascota', 'veterinaria', 'paseador']],
  ['🐱', 'Cats & pets', 'Gatos', 'Gatos', 'Chats', ['nature', 'community'], ['cat', 'kitten', 'pet', 'vet', 'cafe', 'gato', 'mascota', 'veterinaria']],
  ['🌊', 'Water & ocean', 'Agua y mar', 'Água e mar', 'Eau et mer', ['nature', 'sports'], ['wave', 'water', 'ocean', 'sea', 'surf', 'swim', 'river', 'agua', 'mar', 'rio', 'surf']],
  ['⚽', 'Soccer & football', 'Fútbol', 'Futebol', 'Football', ['sports'], ['soccer', 'football', 'match', 'pitch', 'sport', 'futbol', 'cancha', 'partido', 'pelota']],
  ['🏀', 'Basketball', 'Básquetbol', 'Basquete', 'Basket-ball', ['sports'], ['basketball', 'court', 'hoops', 'sport', 'basquet', 'baloncesto', 'cancha']],
  ['🎮', 'Gaming & esports', 'Videojuegos', 'Games', 'Jeux vidéo', ['entertainment', 'tech'], ['game', 'gaming', 'esports', 'arcade', 'console', 'videojuegos', 'consola', 'gamer']],
  ['🎧', 'Audio & podcast', 'Audio', 'Áudio', 'Audio', ['entertainment', 'tech'], ['headphones', 'audio', 'podcast', 'music', 'dj', 'sound', 'auriculares', 'sonido', 'estudio']],
  ['📱', 'Mobile & phone', 'Celular', 'Celular', 'Téléphone', ['tech', 'services'], ['phone', 'mobile', 'smartphone', 'app', 'repair', 'cell', 'celular', 'movil', 'telefono', 'reparacion']],
  ['⌚', 'Watch & schedule', 'Reloj', 'Relógio', 'Montre', ['tech', 'shopping', 'services'], ['watch', 'time', 'schedule', 'smartwatch', 'clock', 'reloj', 'horario', 'puntual']],
  ['🎁', 'Gifts & promos', 'Regalos', 'Presentes', 'Cadeaux', ['shopping', 'community'], ['gift', 'present', 'promo', 'voucher', 'reward', 'regalo', 'obsequio', 'premio']],
  ['🎈', 'Celebration', 'Fiesta', 'Festa', 'Fête', ['entertainment', 'community'], ['balloon', 'party', 'kids', 'event', 'celebration', 'globo', 'fiesta', 'cumpleanos']],
  ['🔑', 'Keys & locksmith', 'Llaves', 'Chaves', 'Clés', ['services', 'places'], ['key', 'locksmith', 'access', 'real estate', 'rent', 'llave', 'cerrajeria', 'acceso', 'alquiler']],
  ['🔒', 'Security & lock', 'Seguridad', 'Segurança', 'Sécurité', ['services', 'tech', 'places'], ['lock', 'security', 'private', 'safe', 'cybersecurity', 'seguridad', 'candado', 'privado', 'vigilancia']],
  ['💎', 'Luxury & jewelry', 'Joyería', 'Joalheria', 'Bijouterie', ['shopping', 'finance'], ['diamond', 'gem', 'jewelry', 'luxury', 'premium', 'joya', 'diamante', 'lujo']],

  // Additional rich domain emojis (jobs, services, food, transport, health, construction, announcements, community)
  ['🧑‍💻', 'Developer', 'Programador', 'Programador', 'Développeur', ['jobs', 'tech'], ['developer', 'programmer', 'programador', 'software', 'engineer', 'coder', 'dev', 'tech', 'it', 'desarrollador', 'informatica']],
  ['👩‍💻', 'Tech developer', 'Programadora', 'Programadora', 'Développeuse', ['jobs', 'tech'], ['developer', 'programmer', 'programador', 'software', 'engineer', 'coder', 'dev', 'woman in tech', 'desarrolladora']],
  ['👨‍💻', 'Software engineer', 'Ingeniero SW', 'Engenheiro SW', 'Ingénieur log.', ['jobs', 'tech'], ['developer', 'programmer', 'programador', 'software', 'engineer', 'coder', 'dev', 'ingeniero']],
  ['👷', 'Builder & worker', 'Obrero', 'Operário', 'Ouvrier', ['jobs', 'construction'], ['worker', 'builder', 'construction', 'engineer', 'safety', 'helmet', 'obra', 'construccion', 'albanil', 'casco']],
  ['🧑‍🍳', 'Chef & cook', 'Chef', 'Chef', 'Chef', ['jobs', 'food'], ['chef', 'cook', 'culinary', 'gastronomia', 'restaurant', 'bakery', 'cocinero', 'cocina', 'pastelero']],
  ['🧑‍🔧', 'Technician & mechanic', 'Técnico', 'Técnico', 'Technicien', ['jobs', 'services', 'construction'], ['mechanic', 'technician', 'repair', 'maintenance', 'plumber', 'electrician', 'mecanico', 'tecnico', 'reparacion']],
  ['🧑‍🏫', 'Teacher & tutor', 'Docente', 'Professor', 'Enseignant', ['jobs', 'education'], ['teacher', 'tutor', 'professor', 'instructor', 'class', 'docente', 'profesor', 'maestro', 'clases']],
  ['🧑‍⚕️', 'Health worker', 'Personal salud', 'Profissional saúde', 'Soignant', ['jobs', 'health'], ['doctor', 'nurse', 'healthcare', 'medical', 'paramedic', 'clinica', 'medico', 'enfermero', 'salud']],
  ['✂️', 'Salon & barber', 'Peluquería', 'Salão', 'Coiffure', ['services', 'jobs'], ['scissors', 'haircut', 'barber', 'salon', 'tailor', 'peluqueria', 'barberia', 'corte', 'costura']],
  ['📢', 'Announcement', 'Anuncio', 'Anúncio', 'Annonce', ['announcements', 'community'], ['megaphone', 'announcement', 'broadcast', 'news', 'alert', 'notice', 'aviso', 'anuncio', 'comunicado', 'novedad']],
  ['📣', 'Promo & megaphone', 'Promoción', 'Promoção', 'Promotion', ['announcements', 'shopping'], ['cheering', 'megaphone', 'promo', 'campaign', 'event', 'aviso', 'promocion', 'oferta', 'campana']],
  ['🔔', 'Alerts & updates', 'Alertas', 'Alertas', 'Alertes', ['announcements'], ['bell', 'notification', 'alert', 'reminder', 'news', 'campana', 'notificacion', 'alerta', 'aviso']],
  ['🚨', 'Urgent alert', 'Urgente', 'Urgente', 'Urgence', ['announcements', 'health', 'transport'], ['siren', 'emergency', 'urgent', 'police', 'warning', 'alert', 'emergencia', 'alerta', 'urgencia']],
  ['🚑', 'Ambulance', 'Ambulancia', 'Ambulância', 'Ambulance', ['health', 'transport'], ['ambulance', 'emergency', 'healthcare', 'medical', 'paramedic', 'emergencia', 'urgencia', 'salud']],
  ['🚒', 'Fire department', 'Bomberos', 'Bombeiros', 'Pompiers', ['services', 'transport', 'announcements'], ['fire', 'firetruck', 'emergency', 'rescue', 'bomberos', 'rescate', 'emergencia']],
  ['🚓', 'Police & patrol', 'Policía', 'Polícia', 'Police', ['services', 'transport', 'places'], ['police', 'patrol', 'security', 'station', 'policia', 'comisaria', 'seguridad']],
  ['🚇', 'Metro & subway', 'Metro', 'Metrô', 'Métro', ['transport', 'places'], ['metro', 'subway', 'train', 'rail', 'transit', 'station', 'subte', 'tren', 'estacion', 'transporte']],
  ['🚆', 'Train & rail', 'Tren', 'Trem', 'Train', ['transport', 'places'], ['train', 'railway', 'rail', 'commute', 'station', 'tren', 'ferrocarril', 'estacion']],
  ['✈️', 'Airport & flights', 'Aeropuerto', 'Aeroporto', 'Aéroport', ['transport', 'places'], ['plane', 'airport', 'flight', 'travel', 'airline', 'avion', 'vuelo', 'aeropuerto']],
  ['⛽', 'Gas & charging', 'Combustible', 'Combustível', 'Carburant', ['transport', 'services', 'places'], ['gas', 'fuel', 'petrol', 'station', 'ev', 'estacion de servicio', 'nafta', 'combustible']],
  ['🅿️', 'Parking', 'Estacionamiento', 'Estacionamento', 'Parking', ['transport', 'places'], ['parking', 'garage', 'valet', 'car', 'estacionamiento', 'cochera', 'garaje']],
  ['📈', 'Growth & stocks', 'Crecimiento', 'Crescimento', 'Croissance', ['finance', 'jobs'], ['chart', 'growth', 'stocks', 'finance', 'investment', 'business', 'inversion', 'bolsa', 'crecimiento']],
  ['💵', 'Cash & currency', 'Efectivo', 'Dinheiro', 'Espèces', ['finance'], ['cash', 'dollar', 'bill', 'currency', 'atm', 'finance', 'efectivo', 'billete', 'cambio', 'divisa']],
  ['🧾', 'Billing & receipts', 'Facturación', 'Faturamento', 'Facturation', ['finance', 'services', 'shopping'], ['receipt', 'invoice', 'bill', 'tax', 'accounting', 'factura', 'boleta', 'recibo', 'impuesto']],
  ['🔨', 'Carpentry & build', 'Carpintería', 'Carpintaria', 'Menuiserie', ['construction', 'jobs'], ['hammer', 'build', 'carpentry', 'repair', 'construction', 'martillo', 'carpinteria', 'construccion', 'obra']],
  ['🧱', 'Masonry & bricks', 'Albañilería', 'Alvenaria', 'Maçonnerie', ['construction'], ['brick', 'wall', 'masonry', 'construction', 'building', 'ladrillo', 'pared', 'albanileria', 'obra']],
  ['🏭', 'Factory & industry', 'Industria', 'Indústria', 'Industrie', ['construction', 'places'], ['factory', 'plant', 'manufacturing', 'warehouse', 'industry', 'fabrica', 'industria', 'planta']],
  ['🩹', 'First aid', 'Primeros auxilios', 'Primeiros socorros', 'Premiers secours', ['health'], ['bandage', 'first aid', 'clinic', 'healthcare', 'medical', 'curita', 'primeros auxilios', 'enfermeria']],
  ['🎬', 'Cinema & film', 'Cine', 'Cinema', 'Cinéma', ['entertainment', 'places'], ['cinema', 'movie', 'film', 'theater', 'cine', 'pelicula', 'entretenimiento']],
  ['🎤', 'Live music & karaoke', 'Micrófono', 'Microfone', 'Micro', ['entertainment', 'jobs'], ['mic', 'sing', 'karaoke', 'comedy', 'podcast', 'show', 'cantar', 'espectaculo']],
  ['🎸', 'Music & band', 'Banda', 'Banda', 'Groupe', ['entertainment'], ['guitar', 'rock', 'band', 'music', 'concert', 'guitarra', 'musica']],
  ['🎟️', 'Tickets & events', 'Entradas', 'Ingressos', 'Billets', ['entertainment', 'shopping'], ['ticket', 'admission', 'show', 'event', 'entrada', 'boleto', 'evento']],
  ['🖼️', 'Gallery & art', 'Galería', 'Galeria', 'Galerie', ['entertainment', 'places'], ['gallery', 'painting', 'museum', 'exhibition', 'galeria', 'cuadro', 'arte']],
  ['🏪', 'Convenience store', 'Tienda 24h', 'Loja', 'Supérette', ['shopping', 'places'], ['store', 'shop', 'convenience', '24h', 'kiosco', 'almacen', 'tienda']],
  ['🏬', 'Department store', 'Centro comercial', 'Shopping', 'Grand magasin', ['shopping', 'places'], ['mall', 'shopping center', 'department store', 'shopping', 'galeria']],
  ['🏫', 'School', 'Escuela', 'Escola', 'École', ['education', 'places'], ['school', 'high school', 'academy', 'escuela', 'colegio', 'liceo']],
  ['🏨', 'Hotel & lodging', 'Hotel', 'Hotel', 'Hôtel', ['places', 'services'], ['hotel', 'hostel', 'lodging', 'stay', 'accommodation', 'alojamiento', 'posada']],
  ['🍽', 'Dining', 'Restaurante', 'Restaurante', 'Restaurant', ['food', 'places'], ['dining', 'food', 'gastronomia', 'restaurant']],
  ['🍜', 'Noodles & ramen', 'Ramen', 'Lámen', 'Ramen', ['food'], ['noodles', 'ramen', 'soup', 'asian', 'food', 'gastronomia', 'fideos', 'sopa']],
  ['🍷', 'Wine & bar', 'Vino', 'Vinho', 'Vin', ['food', 'entertainment'], ['wine', 'bar', 'bistro', 'gastronomia', 'vino', 'bodega']],
  ['🍦', 'Ice cream', 'Heladería', 'Sorveteria', 'Glacier', ['food'], ['ice cream', 'gelato', 'dessert', 'food', 'gastronomia', 'helado', 'heladeria']],
  ['🌲', 'Forest & pine', 'Bosque', 'Floresta', 'Forêt', ['nature', 'places'], ['pine', 'forest', 'woods', 'nature', 'bosque', 'naturaleza', 'arbol']],
  ['🏕️', 'Camping', 'Camping', 'Camping', 'Camping', ['nature', 'sports', 'places'], ['camp', 'camping', 'tent', 'outdoors', 'carpa', 'naturaleza']],
  ['🧬', 'Lab & biotech', 'Laboratorio', 'Laboratório', 'Laboratoire', ['health', 'tech', 'education'], ['dna', 'lab', 'laboratory', 'biotech', 'genetics', 'healthcare', 'laboratorio', 'analisis', 'ciencia']],
  ['🧪', 'Testing & lab', 'Análisis', 'Análises', 'Analyses', ['health', 'education', 'tech'], ['test', 'lab', 'chemistry', 'qa', 'science', 'prueba', 'analisis', 'quimica']],
  ['🏋️', 'Gym & fitness', 'Gimnasio', 'Academia', 'Salle de sport', ['sports', 'health'], ['gym', 'fitness', 'workout', 'weights', 'crossfit', 'training', 'gimnasio', 'entrenamiento', 'pesas']],
  ['🚴', 'Cycling', 'Ciclismo', 'Ciclismo', 'Cyclisme', ['sports', 'transport'], ['cycling', 'bike', 'peloton', 'exercise', 'ciclismo', 'bicicleta']],
  ['🏃', 'Running', 'Running', 'Corrida', 'Course', ['sports', 'health'], ['run', 'running', 'jogging', 'marathon', '5k', 'correr', 'maraton', 'atletismo']],
  ['🧘', 'Yoga & wellness', 'Yoga y bienestar', 'Yoga e bem-estar', 'Yoga et bien-être', ['health', 'sports'], ['yoga', 'meditation', 'mindfulness', 'pilates', 'wellness', 'meditacion', 'bienestar', 'pilates']],
  ['🥗', 'Healthy food', 'Comida sana', 'Comida saudável', 'Cuisine saine', ['food', 'health'], ['salad', 'vegan', 'vegetarian', 'healthy', 'organic', 'gastronomia', 'ensalada', 'vegano', 'saludable']],
  ['🍣', 'Sushi & Asian', 'Sushi', 'Sushi', 'Sushi', ['food'], ['sushi', 'japanese', 'asian', 'food', 'gastronomia', 'comida japonesa', 'roll']],
  ['🌮', 'Tacos & Mexican', 'Tacos', 'Tacos', 'Tacos', ['food'], ['taco', 'mexican', 'street food', 'food', 'gastronomia', 'comida mexicana']],
  ['🍰', 'Pastry & desserts', 'Postres', 'Sobremesas', 'Pâtisserie', ['food'], ['cake', 'dessert', 'bakery', 'sweet', 'cafe', 'gastronomia', 'torta', 'pasteleria', 'postre']],
  ['🤝', 'Community & partner', 'Acuerdos', 'Parcerias', 'Partenariat', ['community', 'jobs', 'finance'], ['handshake', 'deal', 'partner', 'volunteer', 'community', 'acuerdo', 'voluntariado', 'comunidad']],
  ['👥', 'Groups & meetups', 'Grupos', 'Grupos', 'Groupes', ['community'], ['users', 'group', 'meetup', 'club', 'team', 'community', 'grupo', 'reunion', 'vecinos', 'equipo']],
  ['♿', 'Accessibility', 'Accesibilidad', 'Acessibilidade', 'Accessibilité', ['community', 'places', 'health'], ['wheelchair', 'accessible', 'accessibility', 'ramps', 'inclusion', 'accesible', 'accesibilidad', 'rampa', 'inclusivo']],
  ['♻️', 'Recycling & eco', 'Reciclaje', 'Reciclagem', 'Recyclage', ['nature', 'community', 'services'], ['recycle', 'recycling', 'eco', 'sustainability', 'green', 'waste', 'reciclaje', 'ecologico', 'sostenible']],
  ['🌱', 'Sustainability & garden', 'Ecología', 'Ecologia', 'Écologie', ['nature', 'community'], ['seedling', 'plant', 'garden', 'eco', 'urban farm', 'huerta', 'planta', 'jardineria']],
  ['⚠️', 'Warning & caution', 'Advertencia', 'Atenção', 'Attention', ['announcements', 'construction'], ['warning', 'caution', 'hazard', 'roadwork', 'alert', 'precaucion', 'peligro', 'obra', 'corte']],
  ['ℹ️', 'Information', 'Información', 'Informação', 'Information', ['announcements', 'places'], ['info', 'information', 'help desk', 'tourist', 'guide', 'informacion', 'ayuda', 'turismo']],
  ['✅', 'Verified & open', 'Verificado', 'Verificado', 'Vérifié', ['announcements', 'services'], ['check', 'verified', 'open', 'approved', 'done', 'ok', 'abierto', 'habilitado', 'confirmado']],
  ['🛑', 'Closed & stop', 'Cerrado', 'Fechado', 'Fermé', ['announcements', 'transport'], ['stop', 'closed', 'halt', 'road closed', 'cerrado', 'pare', 'detener']],

  // NoteCreator Smileys (organized cleanly under 'other' / 'community' / 'announcements')
  ['😀', 'Happy', 'Feliz', 'Feliz', 'Content', ['other'], ['grin', 'smile', 'happy', 'alegre', 'sonrisa']],
  ['😃', 'Cheerful', 'Alegre', 'Alegre', 'Joyeux', ['other'], ['smile', 'happy', 'joy', 'alegria']],
  ['😄', 'Big smile', 'Sonrisa', 'Sorriso', 'Grand sourire', ['other'], ['smile', 'laugh', 'happy', 'sonrisa']],
  ['😁', 'Beaming', 'Radiante', 'Radiante', 'Rayonnant', ['other'], ['grin', 'smile', 'excited']],
  ['😅', 'Relieved', 'Aliviado', 'Aliviado', 'Soulagé', ['other'], ['sweat', 'nervous', 'smile']],
  ['😂', 'Laughing', 'Risa', 'Risos', 'Rire', ['other'], ['lol', 'laugh', 'funny', 'risa', 'gracioso']],
  ['🤣', 'Hilarious', 'Carcajada', 'Gargalhada', 'Mort de rire', ['other'], ['rofl', 'laugh', 'funny', 'humor']],
  ['😊', 'Warm smile', 'Amable', 'Simpático', 'Souriant', ['other', 'community'], ['blush', 'friendly', 'nice', 'amable']],
  ['😇', 'Innocent', 'Inocente', 'Inocente', 'Innocent', ['other'], ['angel', 'halo', 'good']],
  ['🙂', 'Friendly', 'Cordial', 'Cordial', 'Amical', ['other'], ['slight smile', 'friendly', 'ok']],
  ['🙃', 'Playful', 'Travieso', 'Brincalhão', 'Espiègle', ['other'], ['upside down', 'silly', 'playful']],
  ['😉', 'Wink', 'Guiño', 'Piscadela', 'Clin d’œil', ['other'], ['wink', 'hint', 'guino']],
  ['😌', 'Calm', 'Tranquilo', 'Calmo', 'Serein', ['other', 'health'], ['relieved', 'calm', 'peaceful', 'tranquilo', 'relax']],
  ['😍', 'Love it', 'Encantado', 'Apaixonado', 'Adore', ['other', 'community'], ['heart eyes', 'love', 'favorite', 'encanta']],
  ['🥰', 'Adoring', 'Cariñoso', 'Carinhoso', 'Affectueux', ['other', 'community'], ['hearts', 'love', 'warm', 'carino']],
  ['😘', 'Kiss', 'Beso', 'Beijo', 'Bisou', ['other'], ['kiss', 'love', 'beso']],
  ['😗', 'Whistle', 'Silbido', 'Assobio', 'Sifflet', ['other'], ['kiss', 'whistle']],
  ['😙', 'Affection', 'Afecto', 'Afeto', 'Affection', ['other'], ['kiss', 'smile']],
  ['😚', 'Warm kiss', 'Afectuoso', 'Carinho', 'Tendresse', ['other'], ['kiss', 'blush']],
  ['😋', 'Delicious', 'Delicioso', 'Delicioso', 'Délicieux', ['food', 'other'], ['yum', 'tasty', 'delicious', 'food', 'gastronomia', 'rico', 'sabroso']],
  ['😛', 'Cheeky', 'Broma', 'Brincadeira', 'Taquin', ['other'], ['tongue', 'playful']],
  ['😝', 'Silly', 'Divertido', 'Divertido', 'Amusant', ['other'], ['tongue', 'silly']],
  ['😜', 'Winking fun', 'Ocurrente', 'Sapeca', 'Farceur', ['other'], ['wink', 'crazy', 'fun']],
  ['🤪', 'Zany', 'Loco', 'Maluco', 'Loufoque', ['other'], ['zany', 'wild', 'fun']],
  ['🤨', 'Skeptical', 'Escéptico', 'Cético', 'Sceptique', ['other'], ['raised eyebrow', 'doubt', 'question']],
  ['🧐', 'Inspecting', 'Curioso', 'Curioso', 'Curieux', ['other', 'education'], ['monocle', 'inspect', 'research', 'investigacion']],
  ['🤓', 'Nerd & study', 'Estudioso', 'Estudioso', 'Intello', ['education', 'tech', 'other'], ['nerd', 'geek', 'glasses', 'study', 'tech', 'programador']],
  ['😎', 'Cool', 'Genial', 'Legal', 'Cool', ['other', 'entertainment'], ['cool', 'sunglasses', 'awesome', 'genial']],
  ['🤩', 'Starstruck', 'Asombrado', 'Maravilhado', 'Émerveillé', ['entertainment', 'other'], ['star', 'wow', 'amazing', 'increible']],
  ['🥳', 'Celebrating', 'Celebrando', 'Comemorando', 'Fêtard', ['entertainment', 'community'], ['party', 'celebrate', 'birthday', 'fiesta']],
  ['😏', 'Smirk', 'Astuto', 'Esperto', 'Malicieux', ['other'], ['smirk', 'confident']],
  ['😒', 'Unamused', 'Molesto', 'Incomodado', 'Contrarié', ['other'], ['unamused', 'meh']],
  ['😞', 'Disappointed', 'Decepcionado', 'Desapontado', 'Déçu', ['other'], ['sad', 'disappointed', 'triste']],
  ['😔', 'Pensive', 'Pensativo', 'Pensativo', 'Pensif', ['other'], ['pensive', 'sad', 'thoughtful']],
  ['😟', 'Worried', 'Preocupado', 'Preocupado', 'Inquiet', ['other', 'announcements'], ['worried', 'concern']],
  ['😕', 'Confused', 'Confundido', 'Confuso', 'Confus', ['other'], ['confused', 'unsure']],
  ['🙁', 'Frown', 'Triste', 'Triste', 'Triste', ['other'], ['frown', 'unhappy']],
  ['☹️', 'Unhappy', 'Descontento', 'Descontente', 'Mécontent', ['other'], ['sad', 'frown']],
  ['😣', 'Struggling', 'Esfuerzo', 'Esforço', 'Effort', ['other'], ['persevere', 'struggle']],
  ['😖', 'Frustrated', 'Frustrado', 'Frustrado', 'Frustré', ['other'], ['confounded', 'frustrated']],
  ['😫', 'Tired', 'Cansado', 'Cansado', 'Fatigué', ['other'], ['tired', 'exhausted']],
  ['😩', 'Weary', 'Agotado', 'Exausto', 'Épuisé', ['other'], ['weary', 'tired']],
  ['🥺', 'Pleading', 'Por favor', 'Por favor', 'Suppliant', ['other'], ['pleading', 'puppy eyes', 'please']],
  ['😢', 'Crying', 'Llorando', 'Chorando', 'En pleurs', ['other'], ['cry', 'sad', 'tear']],
  ['😭', 'Sobbing', 'Muy triste', 'Muito triste', 'Sanglots', ['other'], ['sob', 'cry', 'sad']],
  ['😤', 'Determined', 'Decidido', 'Determinado', 'Déterminé', ['other'], ['triumph', 'steam', 'determined']],
  ['😠', 'Angry', 'Enojado', 'Bravo', 'Fâché', ['other', 'announcements'], ['angry', 'mad', 'complaint', 'queja']],
  ['😡', 'Furious', 'Furioso', 'Furioso', 'Furieux', ['other', 'announcements'], ['rage', 'angry', 'complaint']],
  ['🤬', 'Outraged', 'Indignado', 'Indignado', 'Outré', ['other'], ['cursing', 'angry']],
  ['🤯', 'Mind blown', 'Impactado', 'Chocado', 'Époustouflé', ['other', 'tech'], ['mind blown', 'wow', 'shock']],
  ['😳', 'Surprised', 'Sorprendido', 'Surpreso', 'Étonné', ['other'], ['flushed', 'surprised']],
  ['🥵', 'Hot weather', 'Mucho calor', 'Muito calor', 'Très chaud', ['nature', 'other'], ['hot', 'heat', 'summer', 'calor']],
  ['🥶', 'Freezing', 'Mucho frío', 'Muito frio', 'Gelé', ['nature', 'other'], ['cold', 'freezing', 'winter', 'frio']],
  ['😱', 'Shocked', 'Asustado', 'Assustado', 'Effrayé', ['other', 'announcements'], ['scream', 'shock', 'scared']],
  ['😨', 'Fearful', 'Temeroso', 'Temeroso', 'Effrayé', ['other'], ['fear', 'scared']],
  ['😰', 'Anxious', 'Ansioso', 'Ansioso', 'Anxieux', ['other'], ['anxious', 'nervous']],
  ['😥', 'Concerned', 'Preocupado', 'Aflito', 'Soucieux', ['other'], ['sad', 'relief']],
  ['😓', 'Stressed', 'Estresado', 'Estressado', 'Stressé', ['other'], ['sweat', 'stress']],
  ['🤗', 'Hug & welcome', 'Abrazo', 'Abraço', 'Câlin', ['community', 'other'], ['hug', 'welcome', 'friendly', 'abrazo', 'bienvenida']],
  ['🤔', 'Thinking', 'Pensando', 'Pensando', 'Réflexion', ['other', 'education'], ['think', 'wonder', 'question', 'duda']],
  ['🤭', 'Oops', 'Ups', 'Ops', 'Oups', ['other'], ['giggle', 'oops']],
  ['🤫', 'Quiet zone', 'Silencio', 'Silêncio', 'Silence', ['places', 'other'], ['quiet', 'shh', 'silent', 'library', 'silencio']],
  ['🤥', 'Skeptical', 'Dudoso', 'Duvidoso', 'Douteux', ['other'], ['lie', 'pinocchio']],
  ['😶', 'Speechless', 'Sin palabras', 'Sem palavras', 'Sans voix', ['other'], ['blank', 'silent']],
  ['😐', 'Neutral', 'Neutral', 'Neutro', 'Neutre', ['other'], ['neutral', 'meh']],
  ['😑', 'Expressionless', 'Serio', 'Sério', 'Inexpressif', ['other'], ['blank', 'flat']],
  ['😬', 'Awkward', 'Incómodo', 'Constrangido', 'Gêné', ['other'], ['grimace', 'awkward']],
  ['🙄', 'Eye roll', 'Fastidio', 'Tédio', 'Exaspéré', ['other'], ['eyeroll', 'annoyed']],
  ['😯', 'Hushed', 'Asombro', 'Surpresa', 'Stupéfait', ['other'], ['hushed', 'surprised']],
  ['😦', 'Frowning', 'Sorpresa', 'Espanto', 'Surpris', ['other'], ['frown', 'open']],
  ['😧', 'Anguished', 'Angustia', 'Angústia', 'Angoissé', ['other'], ['anguish']],
  ['😮', 'Open mouth', 'Wow', 'Uau', 'Oh', ['other'], ['wow', 'amazed']],
  ['😲', 'Astonished', 'Atónito', 'Atônito', 'Ébahi', ['other'], ['astonished', 'shocked']],
  ['🥱', 'Yawning', 'Sueño', 'Sono', 'Bâillement', ['other'], ['yawn', 'tired', 'sleepy']],
  ['😴', 'Sleeping', 'Durmiendo', 'Dormindo', 'Endormi', ['other', 'places'], ['sleep', 'hotel', 'rest', 'dormir', 'descanso']],
  ['🤤', 'Craving', 'Antojo', 'Desejo', 'Envie', ['food', 'other'], ['drool', 'delicious', 'food', 'antojo']],
  ['😪', 'Sleepy', 'Cansancio', 'Cansaço', 'Somnolent', ['other'], ['sleepy', 'tired']],
  ['😵', 'Dizzy', 'Mareado', 'Tonto', 'Étourdi', ['health', 'other'], ['dizzy', 'confused']],
  ['🤐', 'Secret', 'Secreto', 'Segredo', 'Secret', ['other'], ['zipper', 'secret', 'private']],
  ['🥴', 'Woozy', 'Aturdido', 'Tonto', 'Éméché', ['other'], ['woozy', 'tipsy']],
  ['🤢', 'Nausea', 'Náuseas', 'Náusea', 'Nausée', ['health', 'other'], ['sick', 'nausea', 'ill']],
  ['🤮', 'Sick', 'Malestar', 'Mal-estar', 'Malade', ['health', 'other'], ['vomit', 'sick', 'ill']],
  ['🤧', 'Allergy & cold', 'Resfriado', 'Resfriado', 'Rhume', ['health', 'other'], ['sneeze', 'cold', 'allergy', 'alergia', 'resfriado']],
  ['😷', 'Mask & clinic', 'Mascarilla', 'Máscara', 'Masque', ['health', 'community'], ['mask', 'medical', 'health', 'salud', 'tapabocas']],
  ['🤒', 'Fever', 'Fiebre', 'Febre', 'Fièvre', ['health'], ['fever', 'sick', 'thermometer', 'health', 'fiebre', 'salud']],
  ['🤕', 'Injury & care', 'Lesión', 'Lesão', 'Blessure', ['health'], ['injured', 'bandage', 'health', 'herida', 'salud']],

  // Hearts & Symbols from NoteCreator
  ['❤️', 'Favorite & love', 'Favorito', 'Favorito', 'Coup de cœur', ['community', 'health', 'other'], ['heart', 'love', 'like', 'favorite', 'corazon', 'amor', 'salud']],
  ['🧡', 'Warmth', 'Corazón naranja', 'Coração laranja', 'Cœur orange', ['community', 'other'], ['heart', 'orange', 'care']],
  ['💛', 'Friendship', 'Amistad', 'Amizade', 'Amitié', ['community', 'other'], ['heart', 'yellow', 'friendship']],
  ['💚', 'Eco heart', 'Corazón verde', 'Coração verde', 'Cœur vert', ['nature', 'community', 'other'], ['heart', 'green', 'eco']],
  ['💙', 'Trust', 'Corazón azul', 'Coração azul', 'Cœur bleu', ['community', 'other'], ['heart', 'blue', 'trust']],
  ['💜', 'Support', 'Corazón violeta', 'Coração roxo', 'Cœur violet', ['community', 'other'], ['heart', 'purple', 'care']],
  ['🖤', 'Dark heart', 'Corazón negro', 'Coração preto', 'Cœur noir', ['other'], ['heart', 'black']],
  ['🤍', 'Pure heart', 'Corazón blanco', 'Coração branco', 'Cœur blanc', ['other'], ['heart', 'white']],
  ['🤎', 'Earth heart', 'Corazón marrón', 'Coração marrom', 'Cœur marron', ['other'], ['heart', 'brown']],
  ['💔', 'Broken heart', 'Desamor', 'Coração partido', 'Cœur brisé', ['other'], ['broken', 'heart', 'sad']],
  ['❣️', 'Heart exclamation', 'Destacado amor', 'Destaque amor', 'Cœur fort', ['community', 'other'], ['heart', 'love']],
  ['💕', 'Two hearts', 'Pareja', 'Casal', 'Deux cœurs', ['community', 'other'], ['hearts', 'love', 'couple']],
  ['💞', 'Revolving hearts', 'Conexión', 'Conexão', 'Connexion', ['community', 'other'], ['hearts', 'connection']],
  ['💓', 'Heartbeat', 'Latido', 'Batimento', 'Battement', ['health', 'other'], ['heartbeat', 'pulse', 'cardio', 'health']],
  ['💗', 'Growing heart', 'Afecto', 'Afeto', 'Affection', ['community', 'other'], ['heart', 'love']],
  ['💖', 'Sparkling heart', 'Especial', 'Especial', 'Cœur brillant', ['community', 'other'], ['heart', 'sparkle']],
  ['💘', 'Romance', 'Romance', 'Romance', 'Romance', ['other'], ['cupid', 'romance', 'love']],
  ['💝', 'Charity & gift', 'Donación', 'Doação', 'Don', ['community', 'shopping'], ['heart', 'gift', 'charity', 'donation', 'donacion']],
  ['💟', 'Heart emblem', 'Emblema corazón', 'Emblema coração', 'Emblème cœur', ['other'], ['heart', 'decoration']],
  ['☮️', 'Peace', 'Paz', 'Paz', 'Paix', ['community'], ['peace', 'harmony', 'paz']],
  ['✝️', 'Church & faith', 'Iglesia', 'Igreja', 'Église', ['places', 'community'], ['church', 'christian', 'cross', 'iglesia', 'fe']],
  ['☪️', 'Mosque & faith', 'Mezquita', 'Mesquita', 'Mosquée', ['places', 'community'], ['islam', 'mosque', 'crescent', 'mezquita']],
  ['🕉️', 'Spirituality', 'Espiritualidad', 'Espiritualidade', 'Spiritualité', ['community', 'other'], ['om', 'yoga', 'meditation', 'hindu']],
  ['☸️', 'Dharma', 'Dharma', 'Dharma', 'Dharma', ['community', 'other'], ['buddhism', 'wheel', 'meditation']],
  ['✡️', 'Synagogue & faith', 'Sinagoga', 'Sinagoga', 'Synagogue', ['places', 'community'], ['star of david', 'jewish', 'synagogue', 'sinagoga']],
  ['🔯', 'Six-pointed star', 'Estrella', 'Estrela', 'Étoile', ['other'], ['star', 'symbol']],
  ['🕎', 'Menorah', 'Menorá', 'Menorá', 'Ménorah', ['community', 'other'], ['menorah', 'hanukkah', 'holiday']],
  ['☯️', 'Balance & Yin-Yang', 'Equilibrio', 'Equilíbrio', 'Équilibre', ['health', 'community', 'other'], ['yin yang', 'balance', 'zen', 'equilibrio']],
  ['☦️', 'Orthodox cross', 'Cruz ortodoxa', 'Cruz ortodoxa', 'Croix orthodoxe', ['places', 'community'], ['orthodox', 'church']],
  ['🛐', 'Worship place', 'Culto', 'Culto', 'Lieu de culte', ['places', 'community'], ['worship', 'prayer', 'temple']],
  ['🆔', 'ID & documents', 'Identificación', 'Identificação', 'Identité', ['services', 'jobs'], ['id', 'identity', 'document', 'tramite', 'dni', 'cedula']],
  ['☢️', 'Hazard', 'Peligro radiactivo', 'Risco radioativo', 'Danger radioactif', ['announcements', 'construction'], ['hazard', 'radioactive', 'danger', 'warning']],
  ['☣️', 'Biohazard', 'Riesgo biológico', 'Risco biológico', 'Risque biologique', ['health', 'announcements'], ['biohazard', 'medical', 'danger', 'warning']],
  ['📴', 'Phone off', 'Sin señal', 'Sem sinal', 'Mode silencieux', ['tech', 'places'], ['phone off', 'quiet', 'silent']],
  ['📳', 'Silent mode', 'Vibración', 'Vibração', 'Vibreur', ['tech'], ['vibrate', 'mobile', 'phone']],
  ['🆘', 'SOS & help', 'SOS y ayuda', 'SOS e ajuda', 'SOS et secours', ['announcements', 'health', 'services'], ['sos', 'help', 'emergency', 'rescue', 'auxilio', 'ayuda', 'emergencia']],
  ['❌', 'Closed & no', 'No disponible', 'Indisponível', 'Indisponible', ['announcements'], ['cross', 'no', 'closed', 'cancel', 'unavailable', 'cerrado']],
  ['⭕', 'Circle mark', 'Círculo', 'Círculo', 'Cercle', ['announcements', 'other'], ['circle', 'mark', 'ring']],
  ['⛔', 'No entry', 'Prohibido pasar', 'Entrada proibida', 'Sens interdit', ['transport', 'announcements'], ['no entry', 'restricted', 'closed', 'prohibido']],
  ['📛', 'Name badge', 'Credencial', 'Crachá', 'Badge', ['jobs', 'community'], ['badge', 'name', 'id', 'event']],
  ['🚫', 'Prohibited', 'Prohibido', 'Proibido', 'Interdit', ['announcements'], ['prohibited', 'banned', 'forbidden', 'no', 'prohibido']],
  ['💯', 'Top score', '100% recomendado', '100% recomendado', '100% recommandé', ['announcements', 'entertainment'], ['100', 'perfect', 'best', 'score', 'recomendado']],
  ['💢', 'Issue & frustration', 'Incidente', 'Incidente', 'Incident', ['announcements', 'other'], ['anger', 'issue', 'problem']],
  ['♨️', 'Hot springs & spa', 'Termas y spa', 'Termas e spa', 'Thermes et spa', ['health', 'places', 'food'], ['spa', 'hot', 'steam', 'onsen', 'termas', 'sauna']],
  ['🚷', 'No pedestrians', 'Sin peatones', 'Proibido pedestres', 'Interdit aux piétons', ['transport', 'announcements'], ['no pedestrians', 'danger', 'road']],
  ['🚯', 'No littering', 'No tirar basura', 'Não jogue lixo', 'Ne pas jeter', ['nature', 'community'], ['no litter', 'clean', 'eco', 'environment']],
  ['🚳', 'No bicycles', 'Sin bicicletas', 'Proibido bicicletas', 'Interdit aux vélos', ['transport', 'announcements'], ['no bikes', 'pedestrian only']],
  ['🚱', 'Non-potable water', 'Agua no potable', 'Água não potável', 'Eau non potable', ['places', 'health', 'announcements'], ['water', 'warning', 'non-potable']],
  ['🔞', '18+ Adults only', 'Solo +18', 'Proibido menores', '18+ uniquement', ['announcements', 'entertainment'], ['18', 'adults', 'age', 'nightlife']],
  ['📵', 'No phones', 'Sin celulares', 'Proibido celular', 'Téléphone interdit', ['announcements', 'places'], ['no phone', 'quiet', 'theater']],
  ['🚭', 'No smoking', 'No fumar', 'Proibido fumar', 'Défense de fumer', ['announcements', 'places', 'health'], ['no smoking', 'smoke free', 'no fumar']],
  ['❗', 'Important', 'Importante', 'Importante', 'Important', ['announcements'], ['exclamation', 'important', 'alert', 'notice', 'importante']],
  ['❕', 'Notice', 'Aviso', 'Aviso', 'Remarque', ['announcements'], ['exclamation', 'notice']],
  ['❓', 'Question & help', 'Pregunta', 'Pergunta', 'Question', ['announcements', 'community', 'education'], ['question', 'help', 'faq', 'ask', 'duda', 'pregunta', 'ayuda']],
  ['❔', 'Inquiry', 'Consulta', 'Consulta', 'Demande', ['announcements', 'other'], ['question', 'inquiry']],
  ['‼️', 'Urgent notice', 'Muy urgente', 'Muito urgente', 'Très urgent', ['announcements'], ['urgent', 'alert', 'important']],
  ['⁉️', 'Alert question', 'Alerta', 'Alerta', 'Alerte', ['announcements'], ['question', 'surprise', 'alert']],
  ['🔅', 'Low brightness', 'Luz tenue', 'Brilho baixo', 'Luminosité faible', ['tech', 'other'], ['dim', 'brightness']],
  ['🔆', 'High brightness', 'Brillo alto', 'Brilho alto', 'Haute luminosité', ['tech', 'other'], ['bright', 'sun', 'light']],
  ['🔱', 'Maritime & emblem', 'Emblema', 'Emblema', 'Emblème', ['places', 'other'], ['trident', 'maritime', 'navy']],
  ['⚜️', 'Heritage crest', 'Distintivo', 'Distintivo', 'Fleur de lys', ['places', 'entertainment'], ['fleur', 'heritage', 'scout']],
  ['🔰', 'Beginner & driver', 'Principiante', 'Iniciante', 'Débutant', ['education', 'transport'], ['beginner', 'new', 'learner']],
  ['💹', 'Market trend', 'Mercado', 'Mercado', 'Marché', ['finance'], ['yen', 'chart', 'market', 'finance', 'stocks']],
  ['❇️', 'Sparkle mark', 'Brillo', 'Brilho', 'Éclat', ['other'], ['sparkle', 'asterisk']],
  ['✳️', 'Star mark', 'Asterisco', 'Asterisco', 'Astérisque', ['other'], ['star', 'asterisk']],
  ['❎', 'Dismiss', 'Descartar', 'Descartar', 'Annuler', ['announcements', 'other'], ['cross', 'no', 'cancel']],
  ['💠', 'Diamond shape', 'Rombo', 'Losango', 'Losange', ['other'], ['diamond', 'cute']],
  ['🌐', 'Web & international', 'Web e idiomas', 'Web e idiomas', 'Web et international', ['tech', 'community', 'places'], ['globe', 'internet', 'web', 'www', 'online', 'international', 'software', 'red']],
  ['Ⓜ️', 'Metro sign', 'Subte / Metro', 'Metrô', 'Métro', ['transport', 'places'], ['metro', 'subway', 'transit', 'station']],
  ['🏧', 'ATM cash', 'Cajero ATM', 'Caixa eletrônico', 'Distributeur ATM', ['finance', 'places', 'services'], ['atm', 'cash', 'bank', 'withdraw', 'cajero', 'dinero', 'finanzas']],
  ['🛂', 'Passport & customs', 'Migraciones', 'Passaporte', 'Contrôle passeport', ['transport', 'places', 'services'], ['passport', 'border', 'airport', 'travel', 'migraciones']],
  ['🛃', 'Customs', 'Aduana', 'Alfândega', 'Douane', ['transport', 'places'], ['customs', 'baggage', 'airport', 'aduana']],
  ['🛄', 'Baggage claim', 'Equipaje', 'Bagagem', 'Bagages', ['transport', 'places'], ['baggage', 'luggage', 'airport', 'equipaje']],
  ['🛅', 'Left luggage', 'Guardaequipaje', 'Guarda-volumes', 'Consigne', ['transport', 'services'], ['luggage', 'locker', 'storage', 'equipaje']],
  [NO_EMOJI_FILTER_KEY, 'No emoji', 'Sin emoji', 'Sem emoji', 'Sans emoji', ['other'], ['no emoji', 'none', 'empty', 'blank', 'sin emoji', 'ninguno', 'sem emoji', 'sans emoji', 'aucun']],
];

export const EMOJI_CATALOG: ReadonlyArray<EmojiCatalogEntry> = RAW_CATALOG.map(
  ([emoji, en, es, pt, fr, categories, keywords], idx) => ({
    emoji,
    labels: { en, es, pt, fr },
    categories,
    keywords,
    priority: idx,
  })
);

export function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function stripEmojiVariation(emoji: string): string {
  return emoji.replace(/\uFE0F/g, '');
}

export function resolveSupportedLocale(lang?: string): SupportedLocale {
  const base = (lang || 'en').split('-')[0]?.toLowerCase();
  if (base === 'es' || base === 'pt' || base === 'fr') return base;
  return 'en';
}

interface IndexedEmojiEntry {
  entry: EmojiCatalogEntry;
  allLabelsNorm: string[];
  keywordsNorm: string[];
  categoryKeywordsNorm: string[];
  strippedEmoji: string;
}

const CATALOG_BY_EXACT = new Map<string, IndexedEmojiEntry>();
const CATALOG_BY_STRIPPED = new Map<string, IndexedEmojiEntry>();

for (const entry of EMOJI_CATALOG) {
  const allLabelsNorm = Object.values(entry.labels).map(normalizeSearchText);
  const categoryKeywordsNorm: string[] = [];
  for (const catId of entry.categories) {
    const catDef = CATEGORY_MAP.get(catId);
    if (catDef) {
      categoryKeywordsNorm.push(
        ...Object.values(catDef.labels).map(normalizeSearchText),
        ...catDef.searchKeywords.map(normalizeSearchText)
      );
    }
  }
  const keywordsNorm = entry.keywords.map(normalizeSearchText);
  const indexed: IndexedEmojiEntry = {
    entry,
    allLabelsNorm,
    keywordsNorm,
    categoryKeywordsNorm,
    strippedEmoji: stripEmojiVariation(entry.emoji),
  };

  if (!CATALOG_BY_EXACT.has(entry.emoji)) {
    CATALOG_BY_EXACT.set(entry.emoji, indexed);
  }
  if (!CATALOG_BY_STRIPPED.has(indexed.strippedEmoji)) {
    CATALOG_BY_STRIPPED.set(indexed.strippedEmoji, indexed);
  }
}

function getIndexedEntry(emoji: string): IndexedEmojiEntry | undefined {
  return CATALOG_BY_EXACT.get(emoji) ?? CATALOG_BY_STRIPPED.get(stripEmojiVariation(emoji));
}

export function getEmojiLabel(
  emoji: string,
  locale?: string,
  noEmojiFallbackLabel = 'No emoji'
): string {
  if (emoji === NO_EMOJI_FILTER_KEY) {
    const loc = resolveSupportedLocale(locale);
    return CATALOG_BY_EXACT.get(NO_EMOJI_FILTER_KEY)?.entry.labels[loc] || noEmojiFallbackLabel;
  }
  const indexed = getIndexedEntry(emoji);
  if (!indexed) return emoji;
  const loc = resolveSupportedLocale(locale);
  return indexed.entry.labels[loc];
}

export function getEmojiCategories(emoji: string): Exclude<EmojiCategoryId, 'all'>[] {
  const indexed = getIndexedEntry(emoji);
  return indexed ? indexed.entry.categories : ['other'];
}

export function getEmojiCategoryLabel(categoryId: EmojiCategoryId, locale?: string): string {
  const loc = resolveSupportedLocale(locale);
  return CATEGORY_MAP.get(categoryId)?.labels[loc] ?? categoryId;
}

export function compareEmojiCatalogOrder(a: string, b: string): number {
  if (a === NO_EMOJI_FILTER_KEY && b !== NO_EMOJI_FILTER_KEY) return 1;
  if (b === NO_EMOJI_FILTER_KEY && a !== NO_EMOJI_FILTER_KEY) return -1;
  const prioA = getIndexedEntry(a)?.entry.priority ?? Number.MAX_SAFE_INTEGER;
  const prioB = getIndexedEntry(b)?.entry.priority ?? Number.MAX_SAFE_INTEGER;
  if (prioA !== prioB) return prioA - prioB;
  return a.localeCompare(b);
}

export interface EmojiFacetItem {
  value: string;
  label: string;
  count: number;
}

export interface PopulatedCategoryInfo {
  id: EmojiCategoryId;
  label: string;
  count: number;
  priority: number;
}

export function getPopulatedEmojiCategories(
  emojis: ReadonlyArray<EmojiFacetItem>,
  locale?: string
): PopulatedCategoryInfo[] {
  const counts = new Map<EmojiCategoryId, number>();
  counts.set('all', emojis.length);

  for (const item of emojis) {
    const cats = getEmojiCategories(item.value);
    for (const catId of cats) {
      counts.set(catId, (counts.get(catId) ?? 0) + 1);
    }
  }

  return EMOJI_CATEGORIES.filter((cat) => cat.id === 'all' || (counts.get(cat.id) ?? 0) > 0).map(
    (cat) => ({
      id: cat.id,
      label: getEmojiCategoryLabel(cat.id, locale),
      count: counts.get(cat.id) ?? 0,
      priority: cat.priority,
    })
  );
}

function scoreEmojiForQuery(
  emojiValue: string,
  rawQuery: string,
  normalizedQuery: string,
  tokens: string[],
  locale: SupportedLocale
): number {
  const strippedEmoji = stripEmojiVariation(emojiValue);
  const strippedQuery = stripEmojiVariation(rawQuery.trim());

  if (strippedQuery && strippedEmoji === strippedQuery) {
    return 1000;
  }
  if (strippedQuery && strippedEmoji.includes(strippedQuery) && /\p{Extended_Pictographic}/u.test(strippedQuery)) {
    return 900;
  }

  const indexed = getIndexedEntry(emojiValue);
  if (!indexed) {
    // Unknown custom emoji only matches direct emoji query above or exact string match
    return normalizeSearchText(emojiValue).includes(normalizedQuery) ? 500 : 0;
  }

  const activeLabelNorm = normalizeSearchText(indexed.entry.labels[locale]);
  const activeLabelWords = activeLabelNorm.split(/[\s/&,-]+/).filter(Boolean);
  const allLabelWords = indexed.allLabelsNorm.flatMap((l) => l.split(/[\s/&,-]+/).filter(Boolean));

  let totalScore = 0;

  for (const tok of tokens) {
    let tokScore = 0;

    if (activeLabelNorm === tok) {
      tokScore = Math.max(tokScore, 140);
    } else if (indexed.allLabelsNorm.some((l) => l === tok)) {
      tokScore = Math.max(tokScore, 125);
    }

    if (activeLabelWords.some((w) => w.startsWith(tok))) {
      tokScore = Math.max(tokScore, 105);
    } else if (allLabelWords.some((w) => w.startsWith(tok))) {
      tokScore = Math.max(tokScore, 95);
    }

    if (indexed.keywordsNorm.some((kw) => kw === tok)) {
      tokScore = Math.max(tokScore, 90);
    } else if (
      tok.length >= 2 &&
      indexed.keywordsNorm.some((kw) =>
        kw.split(/\s+/).some((kwWord) => kwWord.startsWith(tok))
      )
    ) {
      tokScore = Math.max(tokScore, 70);
    }

    if (
      activeLabelNorm.includes(tok) ||
      indexed.allLabelsNorm.some((l) => l.includes(tok)) ||
      (tok.length >= 2 && indexed.keywordsNorm.some((kw) => kw.includes(tok)))
    ) {
      tokScore = Math.max(tokScore, 50);
    }

    if (indexed.categoryKeywordsNorm.some((cw) => cw === tok)) {
      tokScore = Math.max(tokScore, 45);
    } else if (
      tok.length >= 2 &&
      indexed.categoryKeywordsNorm.some((cw) => cw.startsWith(tok) || cw.includes(tok))
    ) {
      tokScore = Math.max(tokScore, 30);
    }

    if (tokScore === 0) {
      return 0;
    }

    totalScore += tokScore;
  }

  if (
    activeLabelNorm === normalizedQuery ||
    indexed.keywordsNorm.some((kw) => kw === normalizedQuery)
  ) {
    totalScore += 40;
  } else if (
    activeLabelNorm.includes(normalizedQuery) ||
    indexed.keywordsNorm.some((kw) => kw.includes(normalizedQuery))
  ) {
    totalScore += 20;
  }

  return totalScore;
}

export function filterAndSortEmojis<T extends EmojiFacetItem>(
  emojis: ReadonlyArray<T>,
  options: {
    query: string;
    category: EmojiCategoryId;
    locale?: string;
  }
): T[] {
  const { query, category, locale } = options;
  const resolvedLocale = resolveSupportedLocale(locale);
  const normalizedQuery = normalizeSearchText(query);

  const categoryFiltered =
    category === 'all'
      ? emojis
      : emojis.filter((item) => getEmojiCategories(item.value).includes(category));

  if (!normalizedQuery) {
    return [...categoryFiltered];
  }

  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return [...categoryFiltered];
  }

  const scored: Array<{ item: T; score: number; index: number }> = [];
  categoryFiltered.forEach((item, index) => {
    const score = scoreEmojiForQuery(item.value, query, normalizedQuery, tokens, resolvedLocale);
    if (score > 0) {
      scored.push({ item, score, index });
    }
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  return scored.map((s) => s.item);
}
