/** @type {import('tailwindcss').Config} */
export default {
  // Fichiers de test exclus : leurs querySelector('.foo') et données
  // factices contiennent des mots qui ressemblent à des classes Tailwind
  // (ex: '.relative', '.overflow-hidden') sans en être un vrai usage JSX —
  // sans cette exclusion, chaque nouveau test fait dériver légèrement le
  // CSS de prod généré, pour des classes jamais réellement rendues.
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}', '!./src/**/*.test.{js,ts,jsx,tsx}', '!./src/test/**'],
  theme: {
    extend: {
      colors: {
        primary: {
          50:  '#f0fdf4',
          100: '#dcfce7',
          200: '#bbf7d0',
          300: '#86efac',
          400: '#4ade80',
          500: '#22c55e',
          600: '#16a34a',
          700: '#15803d',
          800: '#166534',
          900: '#14532d',
        },
        // Palette "Banimak" B1 (vert sapin et citron, charte du 11/11/2026).
        // Le nom du token (sage) est conservé tel quel pour ne pas avoir à
        // renommer les ~150 classes bg-sage-*/text-sage-*/etc. déjà utilisées
        // dans toute l'appli — seules les valeurs hex changent (c'était
        // l'ancien orange). 600 = vert sapin #14281F (couleur forte :
        // boutons, liens, accents), 100 = fond doux #E6F1BF, 50 = fond #F4F7EC.
        // Le citron (lime) ne se pose qu'en accent sur fond sapin : seul, il
        // est illisible sur blanc.
        sage: {
          50:  '#f4f7ec',
          100: '#e6f1bf',
          200: '#d4e89a',
          300: '#b4cf6b',
          400: '#6f9a52',
          500: '#2b4a3a',
          600: '#14281f',
          700: '#0f1f17',
          800: '#0b1812',
          900: '#08110c',
        },
        lime: {
          DEFAULT: '#d2ec55',
          soft:    '#e6f1bf',
        },
        // Fond de page : #F4F7EC (fond) et #E6F1BF (fond doux) de la charte.
        cream: {
          DEFAULT: '#f4f7ec',
          soft:    '#e6f1bf',
        },
        // Vert sage : deuxième couleur "de données" à côté de l'orange
        // (sage-*) et du beige, pour remplacer les bleus/violets ponctuels.
        moss: {
          50:  '#f0f4ea',
          100: '#dee8d0',
          200: '#c3d3a8',
          500: '#8fa377',
          600: '#6f8557',
          700: '#566844',
          800: '#3f4d32',
        },
        // Neutres teintés de vert (charte Banimak) : remplacent le gris froid
        // par défaut de Tailwind pour les textes, fonds et bordures ; 900 =
        // texte #0F1F17 de la charte. sand-* sert aux bordures/séparateurs.
        gray: {
          50:  '#f6f8f1',
          100: '#eef1e6',
          200: '#e0e6d4',
          300: '#c7cfbb',
          400: '#99a38d',
          500: '#6b7563',
          600: '#4f5949',
          700: '#3a4334',
          800: '#252c21',
          900: '#0f1f17',
        },
        sand: {
          100: '#ebf0de',
          200: '#dde5ca',
        },
      },
      fontFamily: {
        // Charte Banimak (11/11/2026) : Poppins Bold pour les titres, Public
        // Sans pour les textes — auto-hébergées, pas de CDN tiers. Les noms
        // serif et playfair sont conservés (utilisés par les titres desktop
        // et les entêtes mobile) mais pointent désormais vers Poppins.
        sans: ['Public Sans', 'system-ui', 'sans-serif'],
        serif: ['Poppins', 'system-ui', 'sans-serif'],
        playfair: ['Poppins', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        '2xl': '1rem',
        '3xl': '1.5rem',
      },
      keyframes: {
        // Reprises telles quelles de l'aperçu "Wow / Aurora" validé par la cliente.
        'mesh-drift': {
          '0%':   { backgroundPosition: '10% 20%, 90% 10%, 55% 85%, 15% 90%, 0% 0%' },
          '100%': { backgroundPosition: '30% 35%, 70% 25%, 35% 65%, 30% 75%, 0% 0%' },
        },
        'cat-bob': {
          '0%, 100%': { transform: 'translateY(0) rotate(-3deg)' },
          '50%':      { transform: 'translateY(-7px) rotate(-1deg)' },
        },
        twinkle: {
          '0%, 100%': { opacity: '.2', transform: 'scale(.7) rotate(0deg)' },
          '50%':      { opacity: '1', transform: 'scale(1.15) rotate(15deg)' },
        },
        'fab-pulse': {
          '0%, 100%': { boxShadow: '0 8px 18px -4px rgba(20,40,31,.45)' },
          '50%':      { boxShadow: '0 8px 26px -2px rgba(20,40,31,.7), 0 0 0 7px rgba(210,236,85,.35)' },
        },
        'rise-in': {
          from: { opacity: '0', transform: 'translateY(16px)' },
          to:   { opacity: '1', transform: 'translateY(0)' },
        },
        // Micro-interactions du 08/09/2026 (retour d'Anaïs sur l'aperçu
        // d'animations) : favori qui "pop" au clic, pastille de
        // notification qui pulse, glissement d'un message de confirmation.
        pop: {
          '0%':   { transform: 'scale(1)' },
          '40%':  { transform: 'scale(1.35)' },
          '100%': { transform: 'scale(1)' },
        },
        // Amplitude douce (pas comme la pastille sans chiffre de l'aperçu) :
        // ce badge affiche toujours un nombre, une pulsation trop marquée
        // le rendrait illisible en mouvement.
        'badge-pulse': {
          '0%, 100%': { transform: 'scale(1)', opacity: '1' },
          '50%':      { transform: 'scale(1.12)', opacity: '.85' },
        },
        'toast-in': {
          from: { opacity: '0', transform: 'translateY(-8px)' },
          to:   { opacity: '1', transform: 'translateY(0)' },
        },
        // Écran mobile qui glisse à l'arrivée (changement d'onglet du bas) —
        // CSS pur, rejoué à chaque montage du composant de route (React
        // Router démonte/remonte déjà à la navigation, pas de logique de
        // geste à ajouter). Amplitude faible : un vrai balayage de page
        // demanderait de suivre le doigt, hors scope ici (voir 08/09/2026).
        'mobile-slide-in': {
          from: { opacity: '0', transform: 'translateX(14px)' },
          to:   { opacity: '1', transform: 'translateX(0)' },
        },
      },
      animation: {
        'mesh-drift': 'mesh-drift 16s ease-in-out infinite alternate',
        'cat-bob': 'cat-bob 3.4s ease-in-out infinite',
        twinkle: 'twinkle 2.6s ease-in-out infinite',
        'fab-pulse': 'fab-pulse 2.4s ease-in-out infinite',
        'rise-in': 'rise-in .55s ease-out both',
        pop: 'pop .35s ease-out',
        'badge-pulse': 'badge-pulse 1.6s ease-in-out infinite',
        'toast-in': 'toast-in .25s ease-out both',
        'mobile-slide-in': 'mobile-slide-in .3s ease-out both',
      },
    },
  },
  plugins: [],
}
