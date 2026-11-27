import type { CapacitorConfig } from '@capacitor/cli'

// L'identifiant (appId) est DÉFINITIF une fois l'application publiée sur l'App Store / Google Play.
const config: CapacitorConfig = {
  appId: 'fr.banimak.app',
  appName: 'Banimak',
  webDir: 'dist',
  ios: {
    // Sans cela, le contenu passe sous l'heure et l'encoche de l'iPhone.
    contentInset: 'automatic',
    backgroundColor: '#F4F7EC',
  },
}

export default config
