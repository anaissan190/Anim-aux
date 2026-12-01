// src/pages/DoctorDashboard.tsx
import { useState, useEffect, useRef } from 'react'
import { Link, useSearchParams, useNavigate } from 'react-router-dom'
import { canSellSubscriptions } from '@/lib/nativeApp'
import { fr } from 'date-fns/locale'
import { formatInTimeZone } from 'date-fns-tz'
import { parisDateKey, parisDayOfWeek, parisTimeToUtc, parisStartOfWeekKey, addDaysToDateKey, parisMinutesOfDay, PARIS_TZ } from '@/lib/parisTime'
import { validateRanges, findConflict, buildAvailabilityRows, suggestNextRange, describeAddition, WEEK_ORDER, WEEKDAYS, DAY_NAMES, type TimeRange } from '@/lib/availabilityRanges'
import Navbar from '@/components/ui/Navbar'
import PushNotificationBanner from '@/components/ui/PushNotificationBanner'
import PrelaunchPlanBanner from '@/components/doctor/PrelaunchPlanBanner'
import BookingQuotaBanner from '@/components/doctor/BookingQuotaBanner'
import CardOnFileBox, { CardReturnNotice } from '@/components/doctor/CardOnFileBox'
import OnboardingSteps from '@/components/doctor/OnboardingSteps'
import DoctorMobileTabBar from '@/components/mobile/DoctorMobileTabBar'
import RichTextEditor from '@/components/ui/RichTextEditor'
import { supabase } from '@/lib/supabase'
import AppointmentCard from '@/components/appointment/AppointmentCard'
import { useCurrentDoctor, useDoctorAppointments, useAvailabilities, useDoctorReviews, useReplyToReview, useMyClinic, useClinicMembers, useClinicAppointments, useCreateClinic, useJoinClinic, useClinicServices, useAddClinicService, useDeleteClinicService, useDoctorServices, useAddDoctorService, useDeleteDoctorService, useUpdateClinic, useConversation, useSendMessage, useConversationPartners, useMarkConversationRead, useDoctorPatientAnimals, useCreateAvailabilities, useDeleteAvailability, useBlockedSlots, useCreateBlockedSlot, useDeleteBlockedSlot, useUpdateProfile, useUpdateDoctor, useDeleteAccount, useRemoveClinicMember, useClinicAvailabilities, useClinicBlockedSlotsAll, useAppointmentDocuments, useInviteClinicSecretary, useClinicStaffList, useExportMyData, useMyWaitlistCount, useDeleteClinic, useRemoveClinicSecretary, useSignedDocumentUrls, useDoctorHasPro, useDoctorQuota, useMyCard, useLaunchSettings, useMySubscriptions, useClinicReviews,
  useDoctorVerificationDocuments, useUploadVerificationDocument, useDeleteVerificationDocument, useMyVerificationRejectedReason, useAcceptEthicsCharter,
  usePushSubscriptionStatus, useEnablePushNotifications, useDisablePushNotifications, useMessagingRealtime,
  useCalendarFeedToken, useRegenerateCalendarFeedToken, useReceivedReferrals } from '@/hooks/useData'
import { useAuthStore } from '@/lib/authStore'
import { PRACTITIONER_TYPES, getPractitionerType, getPractitionerTypesBySpecialties } from '@/lib/practitionerTypes'
import PractitionerTypePicker from '@/components/doctor/PractitionerTypePicker'
import { SPECIES_EMOJI, PRACTICE_SPECIES_OPTIONS } from '@/lib/animalSpecies'
import { type DoctorTab as Tab, ALL_DOCTOR_TAB_IDS as ALL_TAB_IDS } from '@/lib/doctorDashboardTabs'
import { computeDoctorStats, patientsToReengage, monthlyBreakdown } from '@/lib/doctorStats'
import { clinicStatsTable, clinicMonthlyTotals, unclosedPastCount, reviewSummary, upcomingAppointments } from '@/lib/clinicStats'
import { cabinetSections, parseCabinetSection, type CabinetSection } from '@/lib/cabinetSections'
import ClinicOverview, { ClinicHeader } from '@/components/doctor/ClinicOverview'
import { removeStoredFiles } from '@/lib/storageCleanup'
import DoctorStatsPanel from '@/components/doctor/DoctorStatsPanel'
import ClinicStatsPanel from '@/components/doctor/ClinicStatsPanel'
import ProfileSummary from '@/components/doctor/ProfileSummary'
import SubTabs from '@/components/ui/SubTabs'
import Toggle from '@/components/ui/Toggle'
import { PROFILE_SECTIONS, parseProfileSection, type ProfileSection } from '@/lib/profileSections'
import { profileCompleteness } from '@/lib/profileCompleteness'
import AnimatedBar from '@/components/ui/AnimatedBar'
import AnimatedCounter from '@/components/ui/AnimatedCounter'
import { showToast } from '@/lib/toast'
import { ETHICS_CHARTER_CLAUSES } from '@/lib/ethicsCharter'
import { compressImage } from '@/lib/compressImage'
import ReportButton from '@/components/ui/ReportButton'
import { clinicStatusText, clinicSeatsLeft, MAX_CLINIC_PRACTITIONERS, PLAN_LABEL, CLINIC_PLAN_LABEL } from '@/lib/doctorPlan'
import UpgradePanel from '@/components/doctor/UpgradePanel'
import { hasSubscriptionToEnd } from '@/lib/subscription'
import { isTabLocked, LOCKED_TAB_PITCH } from '@/lib/doctorDashboardTabs'
import { BILLING_UNIT_LABEL, formatServicePrice, type BillingUnit } from '@/lib/stays'

// La barre d'onglets (Accueil, Mes patients, Tarifs, Disponibilités, Avis)
// est désormais affichée dans la Navbar, à la suite du logo, pour être
// visible dès l'arrivée sur la page d'accueil sans clic supplémentaire —
// voir src/components/ui/Navbar.tsx. Ce fichier ne gère plus que le
// contenu de chaque onglet, piloté par le paramètre d'URL ?tab=.

// Partagée entre l'écran de blocage (praticien pas encore vérifié) et
// l'onglet "Vérification de mon profil" — un seul endroit à mettre à jour
// pour ajouter un type de document (ex: Extrait Kbis, absent jusqu'ici
// alors que c'est le justificatif le plus courant pour une entreprise).
const VERIFICATION_DOC_TYPES = [
  'Diplôme', 'Attestation de formation / certification', "Carte professionnelle / Numéro d'ordre", 'Extrait Kbis', "Pièce d'identité", 'Autre',
]


const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche']

export default function DoctorDashboard() {
  const { profile } = useAuthStore()
  const { data: doctor, isLoading: doctorLoading } = useCurrentDoctor()
  // Offre : `false` = offre gratuite (fiche seulement) ; `undefined` tant que la base n'a pas répondu.
  const { data: hasPro } = useDoctorHasPro(doctor?.id)
  const { data: quota } = useDoctorQuota(doctor?.id)
  const { data: savedCard } = useMyCard()
  const { data: launch } = useLaunchSettings()
  const { data: mySubscriptions = [] } = useMySubscriptions()
  // Exemple de placeholder pour "Nom de prestation" adapté au métier réel
  // plutôt que systématiquement "Vaccination" — sans rapport pour un
  // comportementaliste, toiletteur, éducateur canin... (repéré en
  // préparant une démo à une comportementaliste).
  const servicePlaceholderExample = getPractitionerTypesBySpecialties(doctor?.specialties)[0]?.services[0]?.name ?? 'Vaccination'
  const { data: verificationRejectedReason } = useMyVerificationRejectedReason(doctor?.verification_status === 'rejected')
  const acceptEthicsCharter = useAcceptEthicsCharter()
  const { data: appointments = [], isLoading } = useDoctorAppointments(doctor?.id)
  const { data: availabilities = [] } = useAvailabilities(doctor?.id ?? '')
  const { data: reviews = [] } = useDoctorReviews(doctor?.id ?? '')
  const replyToReview = useReplyToReview()
  const [replyingToId, setReplyingToId] = useState<string | null>(null)
  const [replyDraft, setReplyDraft] = useState('')
  const [replyError, setReplyError] = useState('')

  function startReply(reviewId: string, existing?: string | null) {
    setReplyError('')
    setReplyingToId(reviewId)
    setReplyDraft(existing ?? '')
  }

  async function submitReply(reviewId: string) {
    if (!doctor) return
    setReplyError('')
    try {
      await replyToReview.mutateAsync({ reviewId, doctorId: doctor.id, reply: replyDraft })
      setReplyingToId(null)
      setReplyDraft('')
    } catch (e: any) {
      setReplyError(e.message ?? "Erreur lors de l'envoi de la réponse.")
    }
  }

  const { data: clinic, isLoading: clinicLoading } = useMyClinic(doctor?.id)
  const { data: patientAnimals = [], isLoading: patientAnimalsLoading } = useDoctorPatientAnimals(doctor?.id, clinic?.id, !clinicLoading)
  const [patientSearch, setPatientSearch] = useState('')
  const filteredPatientAnimals = patientAnimals.filter((a: any) => {
    const q = patientSearch.trim().toLowerCase()
    if (!q) return true
    return a.name?.toLowerCase().includes(q) || a.ownerName?.toLowerCase().includes(q)
  })
  const createAvailabilities = useCreateAvailabilities()
  const deleteAvailability = useDeleteAvailability()
  const [showAddSlot, setShowAddSlot] = useState(false)
  // Jours cochés (0 = dimanche … 6 = samedi) et plages horaires saisies : voir lib/availabilityRanges.ts.
  const [slotDays, setSlotDays] = useState<number[]>([1])
  const [slotRanges, setSlotRanges] = useState<TimeRange[]>([{ start_time: '09:00', end_time: '18:00' }])
  const [slotError, setSlotError] = useState('')

  const { data: blockedSlots = [] } = useBlockedSlots(doctor?.id)
  const createBlockedSlot = useCreateBlockedSlot()
  const deleteBlockedSlot = useDeleteBlockedSlot()
  const [showAddBlocked, setShowAddBlocked] = useState(false)
  const [blockedForm, setBlockedForm] = useState({ start_date: '', end_date: '', reason: '' })
  const [blockedError, setBlockedError] = useState('')

  const updateProfile = useUpdateProfile()
  const updateDoctorInfo = useUpdateDoctor()
  const [profileForm, setProfileForm] = useState({
    first_name: '', last_name: '', specialties: [] as string[], city: '', address: '', bio: '', phone: '',
    accepted_species: [] as string[], home_visit: false, messaging_enabled: true, is_listed: true,
    // Adresse personnelle (table profiles, distincte de l'adresse du
    // cabinet ci-dessus) — présente sur /profil (patient) mais jusqu'ici
    // jamais exposée ici, alors qu'un médecin y a accès en naviguant
    // directement vers /profil (le lien "Mon profil" de la navbar l'évite
    // en pointant vers cet onglet, mais la route existe). Le contact
    // d'urgence a été ajouté en même temps puis retiré : jugé sans
    // pertinence côté praticien.
    home_address: '',
  })
  const [otherProfession, setOtherProfession] = useState('')
  const [profileError, setProfileError] = useState('')
  const [profileSaved, setProfileSaved] = useState(false)
  const [photoUploading, setPhotoUploading] = useState(false)
  const [photoError, setPhotoError] = useState('')
  const [clinicLogoUploading, setClinicLogoUploading] = useState(false)
  const [clinicLogoError, setClinicLogoError] = useState('')
  const { data: clinicMembers = [] }  = useClinicMembers(clinic?.id)
  // Offre du cabinet : non activé (1 seul praticien, pas de secrétariat) ou abonné (5 praticiens).
  const clinicStatus = clinic ? clinicStatusText(clinic.plan, clinicMembers.length, clinic.max_practitioners) : null
  const { data: clinicStaff = [] }    = useClinicStaffList(clinic?.id)
  const { data: clinicAppts = [], error: clinicApptsError } = useClinicAppointments(clinic?.id)
  const { data: clinicServices = [] } = useClinicServices(clinic?.id)
  const { data: doctorServices = [] } = useDoctorServices(doctor?.id)
  const { data: receivedReferrals = [] } = useReceivedReferrals(doctor?.id)
  const { data: clinicAvailabilities = [] } = useClinicAvailabilities(clinic?.id)
  const { data: clinicBlockedAll = [] }     = useClinicBlockedSlotsAll(clinic?.id)
  const [calendarWeekOffset, setCalendarWeekOffset] = useState(0)
  // Ancré sur le lundi de la semaine à Paris (voir src/lib/parisTime.ts),
  // pas sur le fuseau local de l'appareil — même bug/même précaution que
  // agendaWeekOffset plus bas.
  const calendarWeekDays = (() => {
    const mondayKey = addDaysToDateKey(parisStartOfWeekKey(parisDateKey()), calendarWeekOffset * 7)
    return Array.from({ length: 7 }, (_, i) => parisTimeToUtc(addDaysToDateKey(mondayKey, i), '00:00:00'))
  })()
  const [selectedCalendarDay, setSelectedCalendarDay] = useState<Date>(() => parisTimeToUtc(parisDateKey(), '00:00:00'))
  const [selectedApptDetail, setSelectedApptDetail] = useState<any | null>(null)
  const { data: selectedApptDocuments = [] } = useAppointmentDocuments(selectedApptDetail?.id)
  const resolveDocUrl = useSignedDocumentUrls(selectedApptDocuments.map((d: any) => d.file_url))
  const createClinic      = useCreateClinic()
  const joinClinic        = useJoinClinic()
  const addClinicService  = useAddClinicService()
  const deleteClinicService = useDeleteClinicService()
  const addDoctorService  = useAddDoctorService()
  const deleteDoctorService = useDeleteDoctorService()
  const updateClinic      = useUpdateClinic()
  const [clinicInfoError, setClinicInfoError] = useState('')
  const removeClinicMember = useRemoveClinicMember()
  const [removeMemberError, setRemoveMemberError] = useState('')
  const [confirmRemoveMemberId, setConfirmRemoveMemberId] = useState<string | null>(null)
  const [confirmDeleteClinic, setConfirmDeleteClinic] = useState(false)
  const [deleteClinicError, setDeleteClinicError] = useState('')
  const deleteClinic = useDeleteClinic()
  const removeSecretary = useRemoveClinicSecretary()
  const [confirmRemoveSecretaryId, setConfirmRemoveSecretaryId] = useState<string | null>(null)
  const [removeSecretaryError, setRemoveSecretaryError] = useState('')
  const [confirmDeleteServiceId, setConfirmDeleteServiceId] = useState<string | null>(null)
  const [confirmDeleteBlockedSlotId, setConfirmDeleteBlockedSlotId] = useState<string | null>(null)
  const inviteSecretary = useInviteClinicSecretary()
  const [secretaryEmail, setSecretaryEmail] = useState('')
  const [secretaryInviteError, setSecretaryInviteError] = useState('')
  const [secretaryInviteSuccess, setSecretaryInviteSuccess] = useState(false)
  const [secretaryLoginIdentifier, setSecretaryLoginIdentifier] = useState('')
  const [secretaryPassword, setSecretaryPassword] = useState('')
  const { user, signOut } = useAuthStore()
  const navigate = useNavigate()
  const isClinicAdmin = clinic?.owner_id === user?.id
  // Avis de tous les praticiens du cabinet : seulement pour son créateur (statistiques du cabinet).
  const { data: clinicReviews = [] } = useClinicReviews(isClinicAdmin ? clinicMembers.map((m: any) => m.doctor_id) : [])
  const deleteAccount = useDeleteAccount()
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false)
  const [deleteAccountError, setDeleteAccountError] = useState('')
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const exportMyData = useExportMyData()
  const [exportError, setExportError] = useState('')

  const { data: pushStatus } = usePushSubscriptionStatus()
  const enablePush = useEnablePushNotifications()
  const disablePush = useDisablePushNotifications()
  const [pushError, setPushError] = useState('')

  const { data: calendarFeedToken, error: calendarFeedError } = useCalendarFeedToken()
  const regenerateFeedToken = useRegenerateCalendarFeedToken()
  const [confirmRegenerateFeed, setConfirmRegenerateFeed] = useState(false)
  const [regenerateFeedError, setRegenerateFeedError] = useState('')
  const [feedCopied, setFeedCopied] = useState(false)
  // VITE_SUPABASE_URL plutôt que le domaine du projet codé en dur : sinon
  // en cas de migration/recréation du projet Supabase, cette URL continue
  // silencieusement de pointer vers l'ancien projet (mort) alors que tout
  // le reste de l'appli suit la variable d'environnement — le praticien ne
  // verrait alors plus jamais son agenda se synchroniser, sans erreur visible.
  const calendarFeedUrl = calendarFeedToken
    ? `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/doctor-calendar-feed?token=${calendarFeedToken}`
    : ''

  function handleCopyFeedUrl() {
    navigator.clipboard.writeText(calendarFeedUrl)
    setFeedCopied(true)
    setTimeout(() => setFeedCopied(false), 2000)
  }

  async function handleTogglePush() {
    setPushError('')
    try {
      if (pushStatus?.subscribed) await disablePush.mutateAsync()
      else await enablePush.mutateAsync()
    } catch (e: any) {
      setPushError(e.message ?? "Erreur lors de l'activation des notifications.")
    }
  }

  const { data: verificationDocuments = [] } = useDoctorVerificationDocuments(doctor?.id)
  // En-tête de l'onglet Profil : offre en cours et jauge « Profil complété ».
  const profilePlanLabel = !quota ? '' : !quota.paid ? PLAN_LABEL.free : clinic?.plan === 'cabinet' ? CLINIC_PLAN_LABEL.cabinet : PLAN_LABEL.pro
  const completeness = profileCompleteness({
    avatarUrl: profile?.avatar_url,
    specialties: doctor?.specialties,
    bioHtml: doctor?.bio,
    phone: profile?.phone,
    acceptedSpecies: doctor?.accepted_species,
    hasAddress: clinic ? !!(clinic.address || clinic.city) : !!(doctor?.address || doctor?.city),
    hasVerificationDocument: doctor?.verification_status === 'verified' || verificationDocuments.length > 0,
  })
  const uploadVerificationDocument = useUploadVerificationDocument()
  const deleteVerificationDocument = useDeleteVerificationDocument()
  const [verificationDocType, setVerificationDocType] = useState('Diplôme')
  const [verificationDocLabel, setVerificationDocLabel] = useState('')
  const [verificationPendingFile, setVerificationPendingFile] = useState<File | null>(null)
  const [verificationUploading, setVerificationUploading] = useState(false)
  const [verificationError, setVerificationError] = useState('')
  const [verificationSent, setVerificationSent] = useState(false)

  async function handleUploadVerificationDocument() {
    if (!doctor || !verificationPendingFile) return
    setVerificationUploading(true)
    setVerificationError('')
    setVerificationSent(false)
    try {
      await uploadVerificationDocument.mutateAsync({ doctorId: doctor.id, file: verificationPendingFile, documentType: verificationDocType, label: verificationDocLabel })
      setVerificationDocLabel('')
      setVerificationPendingFile(null)
      setVerificationSent(true)
    } catch (e: any) {
      setVerificationError(e.message ?? "Erreur lors de l'envoi du document.")
    } finally {
      setVerificationUploading(false)
    }
  }

  async function handleExportData() {
    setExportError('')
    try {
      const data = await exportMyData.mutateAsync()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `banimak-mes-donnees-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e: any) {
      setExportError(e.message ?? "Erreur lors de l'export des données.")
    }
  }

  async function handleDeleteAccount() {
    setDeleteAccountError('')
    try {
      // Par la fonction Edge dès qu'il y a quelque chose à arrêter chez Stripe : abonnement, ou carte enregistrée.
      await deleteAccount.mutateAsync({ endSubscription: hasSubscriptionToEnd(mySubscriptions) || !!savedCard })
      await signOut()
      navigate('/')
    } catch (e: any) {
      setDeleteAccountError(e.message ?? 'Erreur lors de la suppression du compte.')
    }
  }

  // Préremplit le formulaire "Mon profil" une seule fois au chargement.
  // Sans le garde-fou `profileInitialized`, ce useEffect se redéclenchait à
  // chaque rafraîchissement en arrière-plan de `profile`/`doctor` (ex: retour
  // sur l'onglet du navigateur) et effaçait ce que le praticien était en
  // train de taper (la bio, notamment).
  const profileInitialized = useRef(false)
  useEffect(() => {
    if (profileInitialized.current) return
    if (!profile || !doctor) return
    // profileForm.specialties stocke des ID de PRACTITIONER_TYPES (pour le
    // picker), pas les libellés bruts de doctor.specialties — un métier
    // sans correspondance connue (profession libre saisie via "Autre")
    // devient un seul "autre", avec son texte d'origine préservé côté
    // otherProfession — sinon ré-enregistrer ce formulaire écrasait la
    // profession personnalisée par le mot générique "Autre" (voir même
    // correctif sur ProfilPage.tsx).
    const ids: string[] = []
    let otherText = ''
    for (const label of doctor.specialties ?? []) {
      const matched = PRACTITIONER_TYPES.find(p => p.label === label)
      if (matched) {
        if (!ids.includes(matched.id)) ids.push(matched.id)
      } else {
        if (!ids.includes('autre')) ids.push('autre')
        otherText = label
      }
    }
    setProfileForm({
      first_name: profile.first_name ?? '',
      last_name: profile.last_name ?? '',
      specialties: ids,
      city: doctor.city ?? '',
      address: doctor.address ?? '',
      bio: doctor.bio ?? '',
      phone: profile.phone ?? '',
      accepted_species: doctor.accepted_species ?? [],
      home_visit: doctor.home_visit ?? false,
      messaging_enabled: doctor.messaging_enabled ?? true,
      is_listed: doctor.is_listed ?? true,
      home_address: profile.address ?? '',
    })
    setOtherProfession(otherText)
    profileInitialized.current = true
  }, [profile, doctor])

  function toggleProfileSpecies(id: string) {
    setProfileForm(f => ({
      ...f,
      accepted_species: f.accepted_species.includes(id)
        ? f.accepted_species.filter(s => s !== id)
        : [...f.accepted_species, id],
    }))
  }

  async function submitProfile() {
    setProfileError('')
    setProfileSaved(false)
    try {
      await Promise.all([
        updateProfile.mutateAsync({
          first_name: profileForm.first_name,
          last_name: profileForm.last_name,
          phone: profileForm.phone,
          address: profileForm.home_address,
        }),
        updateDoctorInfo.mutateAsync({
          specialties: profileForm.specialties
            .map(id => id === 'autre' ? otherProfession.trim() : getPractitionerType(id)?.label)
            .filter((label): label is string => !!label),
          city: profileForm.city,
          address: profileForm.address,
          bio: profileForm.bio,
          accepted_species: profileForm.accepted_species,
          home_visit: profileForm.home_visit,
          messaging_enabled: profileForm.messaging_enabled,
          is_listed: profileForm.is_listed,
        }),
      ])
      setProfileSaved(true)
      setTimeout(() => setProfileSaved(false), 3000)
    } catch (e: any) {
      setProfileError(e.message ?? "Erreur lors de l'enregistrement.")
    }
  }

  async function handlePhotoUpload(file: File) {
    setPhotoUploading(true)
    setPhotoError('')
    try {
      // Compressée avant l'envoi (retour d'Anaïs du 08/09/2026) — voir
      // src/lib/compressImage.ts.
      const compressed = await compressImage(file)
      const ext = compressed.name.split('.').pop()
      const path = `profiles/${user!.id}-${Date.now()}.${ext}`
      const { error: uploadError } = await supabase.storage.from('avatars').upload(path, compressed, { upsert: true })
      if (uploadError) throw uploadError
      const { data } = supabase.storage.from('avatars').getPublicUrl(path)
      const previousAvatar = profile?.avatar_url
      await updateProfile.mutateAsync({ avatar_url: data.publicUrl })
      await removeStoredFiles([previousAvatar])
    } catch (e: any) {
      setPhotoError(e.message ?? "Erreur lors de l'envoi de la photo.")
    } finally {
      setPhotoUploading(false)
    }
  }

  async function handleClinicLogoUpload(file: File) {
    if (!clinic) return
    setClinicLogoUploading(true)
    setClinicLogoError('')
    try {
      // Compressé avant l'envoi (retour d'Anaïs du 08/09/2026) — voir
      // src/lib/compressImage.ts.
      const compressed = await compressImage(file)
      const ext = compressed.name.split('.').pop()
      const path = `clinics/${clinic.id}-${Date.now()}.${ext}`
      const { error: uploadError } = await supabase.storage.from('avatars').upload(path, compressed, { upsert: true })
      if (uploadError) throw uploadError
      const { data } = supabase.storage.from('avatars').getPublicUrl(path)
      await updateClinic.mutateAsync({
        id: clinic.id, name: clinic.name, address: clinic.address ?? undefined,
        city: clinic.city ?? undefined, phone: clinic.phone ?? undefined, logo_url: data.publicUrl,
      })
      await removeStoredFiles([clinic.logo_url])
    } catch (e: any) {
      setClinicLogoError(e.message ?? "Erreur lors de l'envoi du logo.")
    } finally {
      setClinicLogoUploading(false)
    }
  }

  const [searchParams] = useSearchParams()
  const initialTab = searchParams.get('tab')
  const [tab, setTab] = useState<Tab>(
    ALL_TAB_IDS.includes(initialTab as Tab) ? (initialTab as Tab) : 'home'
  )
  // Les icônes Messages/Profil de la Navbar pointent vers cette même page
  // (/dashboard/doctor?tab=...) : comme on y est déjà, React Router ne
  // remonte pas le composant, donc seul le useState initial ne suffit pas —
  // il faut aussi réagir aux changements de ?tab= une fois la page ouverte.
  useEffect(() => {
    const t = searchParams.get('tab')
    if (ALL_TAB_IDS.includes(t as Tab)) setTab(t as Tab)
    setProfileSection(parseProfileSection(searchParams.get('section')))
    setCabinetSectionRaw(searchParams.get('section'))
    // ?view=shared : ouvre directement l'agenda partagé (créer/rejoindre un
    // cabinet), utilisé par le lien de la page profil.
    if (t === 'disponibilites' && searchParams.get('view') === 'shared') setDispoTab('shared')
  }, [searchParams])
  // Sous-onglet de l'onglet Profil (?tab=profil&section=abonnement, par exemple).
  const [profileSection, setProfileSection] = useState<ProfileSection>(parseProfileSection(searchParams.get('section')))
  // Sous-onglet de « Mon cabinet » : la valeur brute est gardée, la section réellement ouverte dépend du rôle.
  const [cabinetSectionRaw, setCabinetSectionRaw] = useState<string | null>(searchParams.get('section'))
  const [apptTab, setApptTab] = useState<'today' | 'week' | 'all'>('today')
  // Décalage en semaines par rapport à la semaine courante (ancrée sur
  // Paris) plutôt qu'un objet Date muté via addDays — même précaution que
  // calendarWeekOffset plus bas : un Date "semaine" recalculé en avançant
  // de 7 jours via date-fns relit le fuseau LOCAL de l'appareil à chaque
  // navigation ‹ ›, ce qui peut dériver de la vraie semaine parisienne pour
  // un praticien en voyage.
  const [agendaWeekOffset, setAgendaWeekOffset] = useState(0)
  const [selectedDay, setSelectedDay] = useState<Date | null>(null)
  const [dispoTab, setDispoTab] = useState<'personal' | 'shared'>(
    initialTab === 'disponibilites' && searchParams.get('view') === 'shared' ? 'shared' : 'personal'
  )
  const [clinicForm, setClinicForm] = useState({ name: '', city: '' })
  const [inviteCode, setInviteCode] = useState('')
  const [clinicMode, setClinicMode] = useState<'none' | 'create' | 'join'>('none')
  const [clinicError, setClinicError] = useState('')

  // Messages
  const [contacts, setContacts] = useState<any[]>([])
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [msgText, setMsgText] = useState('')
  const [showNewMsg, setShowNewMsg] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const bottomRef = useRef<HTMLDivElement>(null)
  const { data: messages = [] } = useConversation(selectedUserId ?? '')
  const send = useSendMessage()
  const { data: partners = [] } = useConversationPartners()
  const markRead = useMarkConversationRead()
  const [messageSearch, setMessageSearch] = useState('')
  const [confirmDeleteConvId, setConfirmDeleteConvId] = useState<string | null>(null)
  // Conversations supprimées : une fois supprimée, un contact issu des RDV
  // (relation permanente) ne doit pas réapparaître tout seul dans le feed —
  // on le masque tant qu'aucun nouveau message n'est rééchangé avec lui.
  // On stocke la date du masquage (et non un simple booléen) pour pouvoir
  // le comparer à last_message_at et le réafficher automatiquement dès
  // qu'un message plus récent arrive, sans dépendre du canal realtime
  // (qui peut ne jamais se déclencher selon la config du projet Supabase).
  const [hiddenConvIds, setHiddenConvIds] = useState<Record<string, string>>(() => {
    if (!user) return {}
    try {
      const raw = JSON.parse(localStorage.getItem(`animeaux-hidden-conversations-${user.id}`) ?? '{}')
      return Array.isArray(raw) ? {} : raw // ancien format (tableau) : on l'ignore
    } catch { return {} }
  })
  function persistHiddenConvIds(map: Record<string, string>) {
    setHiddenConvIds(map)
    if (user) localStorage.setItem(`animeaux-hidden-conversations-${user.id}`, JSON.stringify(map))
  }

  // La liste vient en priorité de get_conversation_partners() (construite
  // directement à partir des messages échangés — fiable, avec les noms
  // résolus), complétée par les patients issus des RDV pour pouvoir démarrer
  // une conversation avec quelqu'un à qui on n'a encore jamais écrit.
  const sortedContacts = (() => {
    const byId = new Map<string, any>()
    partners.forEach(p => byId.set(p.user_id, {
      user_id: p.user_id,
      name: `${p.first_name} ${p.last_name}`.trim(),
      lastAt: p.last_message_at,
      lastContent: p.last_message_content,
      unread: p.unread_count,
    }))
    contacts.forEach(c => { if (!byId.has(c.user_id)) byId.set(c.user_id, c) })
    return [...byId.values()]
      .filter(c => {
        const hiddenAt = hiddenConvIds[c.user_id]
        if (!hiddenAt) return true
        // Reste masqué tant qu'aucun message plus récent que le masquage
        // n'est arrivé (sinon il réapparaît tout seul, même sans que le
        // canal realtime ait notifié à temps).
        if (!c.lastAt) return false
        return new Date(c.lastAt).getTime() > new Date(hiddenAt).getTime()
      })
      .sort((a, b) => {
        if (!a.lastAt && !b.lastAt) return 0
        if (!a.lastAt) return 1
        if (!b.lastAt) return -1
        return new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime()
      })
  })()

  // Recherche par nom de contact OU nom d'un de ses animaux
  const filteredMessageContacts = sortedContacts.filter((c: any) => {
    const q = messageSearch.trim().toLowerCase()
    if (!q) return true
    if (c.name.toLowerCase().includes(q)) return true
    return patientAnimals.some((a: any) => a.owner_id === c.user_id && a.name?.toLowerCase().includes(q))
  })

  // Masquage personnel uniquement : on ne touche jamais aux messages en base
  // (ils sont partagés avec le patient). Supprimer une conversation de son
  // côté ne doit jamais faire disparaître l'historique chez l'autre personne.
  function handleDeleteConversation(otherUserId: string) {
    if (selectedUserId === otherUserId) setSelectedUserId(null)
    setConfirmDeleteConvId(null)
    persistHiddenConvIds({ ...hiddenConvIds, [otherUserId]: new Date().toISOString() })
  }

  // Renvoyer un message à un contact masqué (ou en recevoir un via le
  // realtime) le fait réapparaître immédiatement — sinon le filtre par date
  // s'en charge de toute façon dès le prochain rafraîchissement.
  function unhideConversation(otherUserId: string) {
    if (!(otherUserId in hiddenConvIds)) return
    const { [otherUserId]: _removed, ...rest } = hiddenConvIds
    persistHiddenConvIds(rest)
  }

  useEffect(() => {
    if (selectedUserId) markRead.mutate(selectedUserId)
  }, [selectedUserId])

  useEffect(() => {
    if (!user || tab !== 'messages') return
    async function loadContacts() {
      const doctorRow = await supabase.from('doctors').select('id').eq('user_id', user!.id).single()
      const { data: appts } = await supabase
        .from('appointments')
        .select('patient_id')
        .eq('doctor_id', doctorRow.data?.id)
      const patientIds = [...new Set((appts ?? []).map((a: any) => a.patient_id))]
      if (patientIds.length === 0) { setContacts([]); return }
      // Requête directe sur `profiles` (policy RLS dédiée) : un embed via
      // `users` renvoie null car aucune policy RLS ne permet à un praticien
      // de lire la ligne `users` d'un autre utilisateur (même bug que
      // l'onglet Mes patients).
      const { data: profilesData } = await supabase
        .from('profiles')
        .select('user_id, first_name, last_name')
        .in('user_id', patientIds)
      const list = (profilesData ?? []).map((p: any) => ({ user_id: p.user_id, name: `${p.first_name} ${p.last_name}` }))
      setContacts(list)
    }
    loadContacts()
  }, [user, tab])

  // Sélectionne la première conversation par défaut (activité la plus
  // récente) une fois les données chargées.
  useEffect(() => {
    if (!selectedUserId && sortedContacts.length > 0) setSelectedUserId(sortedContacts[0].user_id)
  }, [sortedContacts.length])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // "Nouveau message" : uniquement les patients avec qui le praticien a eu
  // un rendez-vous (liste `contacts`, dérivée des appointments), filtrés par
  // le texte recherché — jamais une recherche ouverte sur tous les profils.
  const newMsgResults = contacts.filter(c =>
    c.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  )

  // Logique partagée avec MessagesPage.tsx, voir useMessagingRealtime.
  useMessagingRealtime(user?.id, 'doctor-msgs', unhideConversation)
  const [newService, setNewService] = useState<{ name: string; price: string; duration: string; billingUnit: BillingUnit }>({ name: '', price: '', duration: '', billingUnit: 'prestation' })
  const [addingService, setAddingService] = useState(false)

  // Tarifs du cabinet regroupés par praticien — chaque membre inscrit les
  // siens, affichés sous son propre nom.
  const servicesByDoctor = (() => {
    const byId = new Map<string, { doctorId: string; name: string; specialty: string; services: any[] }>()
    for (const s of clinicServices as any[]) {
      const d = s.doctors
      const key = s.doctor_id ?? 'unknown'
      if (!byId.has(key)) {
        byId.set(key, {
          doctorId: key,
          name: d?.profiles ? `${d.profiles.first_name} ${d.profiles.last_name}` : 'Praticien',
          specialty: d?.specialties?.join(' · ') ?? '',
          services: [],
        })
      }
      byId.get(key)!.services.push(s)
    }
    return [...byId.values()]
  })()

  // "Aujourd'hui"/"cette semaine" ancrés sur le jour calendaire à Paris
  // (voir src/lib/parisTime.ts), pas sur le fuseau local de l'appareil —
  // sinon un praticien en voyage voit ses RDV du jour sur le mauvais
  // "aujourd'hui", mal répartis dans le mini calendrier de la semaine.
  const todayKey    = parisDateKey()
  const now         = new Date()
  // Onglet Mon cabinet : section ouverte et chiffres de la vue d'ensemble (créateur seulement).
  const cabinetSection: CabinetSection = parseCabinetSection(cabinetSectionRaw, isClinicAdmin)
  const clinicTable = isClinicAdmin ? clinicStatsTable(clinicMembers as any, clinicAppts as any, clinicAvailabilities as any, clinicReviews, now) : null
  const clinicMonthly = isClinicAdmin ? clinicMonthlyTotals(clinicMembers as any, clinicAppts as any, now) : null
  const clinicMaxMembers = Math.max(clinicMembers.length, clinic?.plan === 'free' ? 1 : (clinic?.max_practitioners ?? MAX_CLINIC_PRACTITIONERS))
  const clinicSeats = clinicSeatsLeft(clinic?.plan, clinicMembers.length, clinic?.max_practitioners)
  const todayAppts  = appointments.filter(a => parisDateKey(new Date(a.start_at)) === todayKey)
  const weekStartKey = addDaysToDateKey(parisStartOfWeekKey(todayKey), agendaWeekOffset * 7)
  const weekStart   = parisTimeToUtc(weekStartKey, '00:00:00')
  const weekDays    = Array.from({ length: 7 }, (_, i) => parisTimeToUtc(addDaysToDateKey(weekStartKey, i), '00:00:00'))
  // Basé sur la semaine actuellement affichée dans le mini calendrier
  // (navigable via ‹ ›), pas sur la semaine réelle en cours : sinon l'onglet
  // "Semaine" et le mini calendrier pouvaient se désynchroniser.
  const weekEnd     = parisTimeToUtc(addDaysToDateKey(weekStartKey, 7), '00:00:00')
  const weekAppts   = appointments.filter(a => {
    const d = new Date(a.start_at)
    return d >= weekStart && d < weekEnd
  })
  const pending    = appointments.filter(a => a.status === 'pending').length
  const nextAppt   = todayAppts.find(a => new Date(a.start_at) >= now)

  const displayAppts =
    selectedDay ? appointments.filter(a => parisDateKey(new Date(a.start_at)) === parisDateKey(selectedDay)) :
    apptTab === 'today' ? todayAppts :
    apptTab === 'week'  ? weekAppts  :
    appointments

  const avgRating = reviews.length
    ? (reviews.reduce((s: number, r: any) => s + r.rating, 0) / reviews.length).toFixed(1)
    : null

  // Statistiques praticien (onglet "Statistiques") — logique pure extraite
  // dans src/lib/doctorStats.ts (testée indépendamment du composant).
  const {
    noShowRate, cancellationRate, totalRevenue, revenueLast30Days, fillRate, hasUnclosedPastAppts,
  } = computeDoctorStats(appointments, availabilities, doctor?.consultation_price ?? 0, now)
  const { data: waitlistCount } = useMyWaitlistCount(doctor?.id)

  // Espace praticien bloqué tant que le dossier n'est pas validé par un
  // admin (demande d'Anaïs le 21/09/2026 : un accès non-bloquant, même
  // limité à "pas visible en recherche", laisse n'importe qui utiliser
  // l'appli sans jamais avoir prouvé son identité/sa formation). Remplace
  // l'ancienne bannière non-bloquante (migration 051) — le dépôt de
  // documents reste possible depuis cet écran, réutilisant les mêmes
  // hooks/état que l'onglet "Vérification de mon profil" plus bas.
  //
  // Volontairement "fail closed" : le premier essai (21/09/2026) testait
  // `doctor && doctor.verification_status !== 'verified'`, qui laissait
  // passer vers le tableau de bord complet si `doctor` restait undefined
  // (requête encore en cours, ou en échec) — l'inverse de ce qu'on veut
  // pour un contrôle d'accès. On bloque désormais par défaut tant qu'on
  // n'a pas la confirmation explicite `verification_status === 'verified'`.
  if (doctorLoading) {
    return (
      <div className="min-h-screen bg-sage-50 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-sage-300 border-t-sage-600 rounded-full animate-spin" />
      </div>
    )
  }

  if (!doctor || doctor.verification_status !== 'verified') {
    return (
      <div className="min-h-screen bg-sage-50">
        <Navbar />
        <div className="max-w-2xl mx-auto px-4 py-12">
          {!doctor ? (
            <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100 text-center">
              <div className="text-5xl mb-4">⚠️</div>
              <h1 className="text-xl font-bold text-gray-900 mb-2">Profil praticien introuvable</h1>
              <p className="text-sm text-gray-500">
                Un problème empêche de charger votre profil praticien. Contactez-nous à{' '}
                <a href="mailto:contact@banimak.fr" className="text-sage-600 underline">contact@banimak.fr</a>{' '}
                pour qu'on puisse le résoudre.
              </p>
            </div>
          ) : (
            <>
              <CardReturnNotice />
              <OnboardingSteps hasDocument={verificationDocuments.length > 0} hasCard={!!savedCard}
                showCard={canSellSubscriptions() && launch?.phase !== 'prelaunch'} />
              <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100 text-center">
                <div className="text-5xl mb-4">{doctor.verification_status === 'rejected' ? '⚠️' : '⏳'}</div>
                <h1 className="text-xl font-bold text-gray-900 mb-2">
                  {doctor.verification_status === 'rejected' ? 'Documents non validés' : 'Votre espace est en attente de validation'}
                </h1>
                <p className="text-sm text-gray-500">
                  {doctor.verification_status === 'rejected'
                    ? (verificationRejectedReason || "Vos documents n'ont pas pu être validés.") + ' Merci de déposer de nouveaux documents ci-dessous.'
                    : "Déposez au moins un document attestant de votre formation ou de votre activité (diplôme, carte professionnelle, extrait Kbis...) pour activer votre espace praticien. Vous pouvez en ajouter plusieurs. Votre dossier sera examiné rapidement."}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 mt-6">
                <h2 className="font-semibold text-gray-900 mb-1">Mes documents justificatifs</h2>
                <p className="text-xs text-gray-500 mb-4">
                  Vous pouvez déposer <strong>plusieurs documents</strong>, un par envoi : diplôme, attestation de certification,
                  carte professionnelle, numéro d&apos;ordre, extrait Kbis du cabinet...
                </p>
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <select className="input text-sm w-auto" value={verificationDocType}
                    onChange={e => setVerificationDocType(e.target.value)}>
                    {VERIFICATION_DOC_TYPES.map(t => <option key={t}>{t}</option>)}
                  </select>
                  <input type="text" className="input text-sm w-auto" placeholder="Nom du document (optionnel)"
                    value={verificationDocLabel} onChange={e => setVerificationDocLabel(e.target.value)} />
                  <label className="btn-secondary text-sm cursor-pointer">
                    Choisir un fichier
                    <input type="file" accept="image/*,.pdf" className="hidden" disabled={verificationUploading}
                      onChange={e => { const f = e.target.files?.[0]; if (f) { setVerificationPendingFile(f); setVerificationSent(false) } e.target.value = '' }} />
                  </label>
                </div>
                {verificationPendingFile && (
                  <div className="flex items-center gap-2 mb-4 text-sm bg-sage-50 rounded-xl px-3 py-2">
                    <span className="flex-1 truncate min-w-0">📎 {verificationPendingFile.name}</span>
                    <button type="button" onClick={() => setVerificationPendingFile(null)}
                      className="text-gray-400 hover:text-red-500 transition-colors" title="Annuler">✕</button>
                    <button type="button" onClick={handleUploadVerificationDocument} disabled={verificationUploading}
                      className="btn-primary text-xs px-3 py-1.5">
                      {verificationUploading ? 'Envoi...' : 'Envoyer'}
                    </button>
                  </div>
                )}
                {!verificationPendingFile && <div className="mb-4" />}
                {verificationError && <p className="text-red-500 text-xs mb-3">{verificationError}</p>}
                {verificationSent && <p className="text-sage-700 text-xs mb-3">✓ Document envoyé. Vous pouvez en ajouter d&apos;autres : un document par envoi.</p>}

                {verificationDocuments.length === 0 ? (
                  <p className="text-xs text-gray-400">Aucun document déposé pour l&apos;instant.</p>
                ) : (
                  <ul className="space-y-2">
                    {verificationDocuments.map((doc: any) => (
                      <li key={doc.id} className="flex items-center justify-between text-sm bg-gray-50 rounded-xl px-3 py-2">
                        <a href={doc.file_url} target="_blank" rel="noreferrer" className="text-sage-600 hover:underline">
                          📄 {doc.document_type}{doc.document_label ? ` — ${doc.document_label}` : ''} ({doc.file_name})
                        </a>
                        <button onClick={() => deleteVerificationDocument.mutate({ id: doc.id, doctorId: doctor.id })}
                          className="text-gray-300 hover:text-red-500 transition-colors" title="Supprimer">
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Étape 3 : carte enregistrée sans rien prélever (migration 141) */}
              <div className="mt-6">
                <CardOnFileBox variant="onboarding" quota={quota} />
              </div>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className={`relative min-h-screen ${tab === 'home' ? 'bg-sage-50' : 'bg-cream'}`}>
      <div className="relative z-10">
      {/* La barre d'onglets (Accueil, Mes patients, Tarifs, Disponibilités,
          Avis) est affichée dans la Navbar elle-même, à la suite du logo —
          voir src/components/ui/Navbar.tsx. */}
      <Navbar />

      <div className="max-w-5xl mx-auto px-4 pt-8 pb-24 md:pb-8">

        {/* Engagement bien-être animal (migration 092) : case à cocher
            obligatoire pour toute NOUVELLE inscription depuis son ajout,
            mais les comptes déjà existants ne l'ont jamais accepté — rappel
            ici tant que ce n'est pas fait, plutôt que de le considérer
            tacitement accepté. */}
        {doctor && !doctor.ethics_charter_accepted_at && (
          <div className="rounded-2xl p-4 mb-6 text-sm bg-moss-50 border border-moss-100 text-moss-800">
            <p className="font-medium mb-2">🐾 Engagement bien-être animal</p>
            <p className="mb-2">En continuant à utiliser Banimak, je m'engage à :</p>
            <ul className="list-disc list-inside space-y-1 mb-3">
              {ETHICS_CHARTER_CLAUSES.map(clause => <li key={clause}>{clause}</li>)}
            </ul>
            <div className="flex items-center gap-3">
              <button onClick={() => acceptEthicsCharter.mutate()} disabled={acceptEthicsCharter.isPending}
                className="btn-primary text-sm">
                {acceptEthicsCharter.isPending ? 'Enregistrement...' : "J'accepte l'engagement"}
              </button>
              <Link to="/engagement" target="_blank" className="underline font-medium">Lire le texte complet</Link>
            </div>
          </div>
        )}

        {/* Onglet fermé par l'offre gratuite : page qui explique l'abonnement. */}
        {isTabLocked(tab, hasPro) && LOCKED_TAB_PITCH[tab] && (
          <UpgradePanel variant="page" title={LOCKED_TAB_PITCH[tab]!.title} body={LOCKED_TAB_PITCH[tab]!.body} />
        )}

        {/* ── ACCUEIL ── */}
        {tab === 'home' && (
          <>
            <CardReturnNotice />
            <BookingQuotaBanner doctorId={doctor?.id} />
            <div className="flex items-start justify-between mb-8">
              <div>
                <h1 className="text-2xl font-bold text-gray-900">
                  Bonjour, {profile?.first_name ?? ''} {profile?.last_name ?? ''} 👋
                </h1>
                <p className="text-gray-500 text-sm mt-1">
                  {doctor?.specialties?.join(' · ')}{doctor?.city ? ` · ${doctor.city}` : ''}
                </p>
              </div>
            </div>

            {/* Les alertes promises (rendez-vous, messages) n'existent pas sans accès aux
                réservations : la bannière ne lui est pas proposée. La cloche reste, elle
                porte le résultat de la vérification du dossier et les nouveaux avis. */}
            <PrelaunchPlanBanner />
            {hasPro !== false && <PushNotificationBanner />}

            {nextAppt && (
              <div className="bg-sage-500 text-white rounded-2xl p-5 mb-6 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium opacity-80 mb-1">Prochain rendez-vous</p>
                  <p className="text-lg font-bold">{formatInTimeZone(new Date(nextAppt.start_at), PARIS_TZ, 'HH:mm', { locale: fr })}</p>
                  <p className="text-sm opacity-90 mt-0.5">{nextAppt.reason ?? 'Consultation'}</p>
                </div>
                <div className="text-4xl">🗓️</div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
              {[
                { label: "Aujourd'hui", value: todayAppts.length, icon: '📅' },
                { label: 'En attente',  value: pending,           icon: '⏳' },
                { label: 'Cette semaine', value: weekAppts.length, icon: '📆' },
                { label: 'Total',       value: appointments.length, icon: '📊' },
              ].map(m => (
                <div key={m.label} className="bg-white rounded-2xl p-4 text-center shadow-sm border border-gray-100">
                  <p className="text-xl mb-1">{m.icon}</p>
                  <p className={`text-3xl font-bold ${m.value === 0 ? 'text-sage-600' : 'text-moss-500'}`}>{m.value}</p>
                  <p className="text-xs text-gray-500 mt-1">{m.label}</p>
                </div>
              ))}
            </div>

            {/* Vue d'ensemble seulement ici — la liste détaillée des RDV et
                le mini calendrier ont déménagé dans l'onglet RDV (id
                'disponibilites', conservé pour ne pas casser les liens
                existants), qui regroupe désormais rendez-vous et gestion
                des disponibilités sur une même page. */}
            <div className="grid md:grid-cols-2 gap-6">
              <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
                <h3 className="font-semibold text-sm text-gray-900 mb-4">Mon profil</h3>
                <div className="space-y-2 text-sm text-gray-600">
                  <div className="flex items-center gap-2"><span>🩺</span><span>{doctor?.specialties?.join(' · ') || '—'}</span></div>
                  <div className="flex items-center gap-2"><span>📍</span><span>{doctor?.city || 'Ville non renseignée'}</span></div>
                  {avgRating && <div className="flex items-center gap-2"><span>⭐</span><span>{avgRating} / 5 ({reviews.length} avis)</span></div>}
                </div>
                <Link to="/dashboard/doctor?tab=profil" className="block w-full mt-4 text-sm py-2 px-4 rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors text-center">
                  Modifier mon profil
                </Link>
              </div>
              <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
                <h3 className="font-semibold text-sm text-gray-900 mb-4">Actions rapides</h3>
                <div className="space-y-2">
                  <Link to="/dashboard/doctor?tab=disponibilites" className="flex items-center gap-3 w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 transition-colors">
                    <span>📅</span> Mes rendez-vous
                  </Link>
                  <Link to="/dashboard/doctor?tab=messages" className="flex items-center gap-3 w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 transition-colors">
                    <span>💬</span> Messages
                  </Link>
                  <Link to="/dashboard/doctor?tab=tarifs" className="flex items-center gap-3 w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 transition-colors">
                    <span>💰</span> Mes tarifs
                  </Link>
                  <Link to="/sejours" className="flex items-center gap-3 w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 transition-colors">
                    <span>🛏️</span> Séjours et occupation
                  </Link>
                  {/* Espace secrétariat : compte à part entière avec ses
                      propres identifiants — ce lien renvoie vers la page
                      de connexion, pas vers un dashboard partagé avec
                      cette session (voir invite-clinic-secretary). */}
                  {clinic && (
                    <Link to="/login" className="flex items-center gap-3 w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 transition-colors">
                      <span>🏥</span> Espace secrétariat
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </>
        )}

        {/* ── MES PATIENTS ── */}
        {tab === 'patients' && !isTabLocked('patients', hasPro) && (
          <div className="animate-rise-in">
            <Link to="/dashboard/doctor?tab=home"
              className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-sage-600 transition-colors mb-4">
              ← Mon espace
            </Link>
            <div className="mb-6">
              <h2 className="text-xl font-bold text-gray-900">Mes patients</h2>
              <p className="text-sm text-gray-500 mt-1">
                {clinic
                  ? "Animaux des patients ayant un rendez-vous confirmé ou terminé avec vous ou un confrère de votre cabinet — utile pour consulter un dossier si un collègue est absent."
                  : "Animaux des patients ayant un rendez-vous confirmé ou terminé avec vous."}
              </p>
            </div>
            {patientAnimals.length > 0 && (
              <input
                type="text"
                value={patientSearch}
                onChange={e => setPatientSearch(e.target.value)}
                placeholder="Rechercher par nom d'animal ou de propriétaire..."
                className="input text-sm mb-4 max-w-md"
              />
            )}
            {clinicLoading || patientAnimalsLoading ? (
              <div className="bg-white rounded-2xl p-10 text-center border border-gray-100">
                <p className="text-gray-400 text-sm">Chargement...</p>
              </div>
            ) : patientAnimals.length === 0 ? (
              <div className="bg-white rounded-2xl p-10 text-center border border-gray-100">
                <p className="text-3xl mb-3">🐾</p>
                <p className="text-gray-500 text-sm">Aucun animal suivi pour l'instant.</p>
              </div>
            ) : filteredPatientAnimals.length === 0 ? (
              <div className="bg-white rounded-2xl p-10 text-center border border-gray-100">
                <p className="text-3xl mb-3">🔍</p>
                <p className="text-gray-500 text-sm">Aucun résultat pour cette recherche.</p>
              </div>
            ) : (
              // Galerie photo — mêmes codes que "Mes animaux" côté patient
              // (option choisie par Anaïs le 07/09/2026, après plusieurs
              // propositions), au lieu des petites tuiles carrées grises.
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3">
                {filteredPatientAnimals.map((a: any, i: number) => {
                  const isColleaguePatient = clinic && a.referentDoctorId && a.referentDoctorId !== doctor?.id
                  const referentName = isColleaguePatient
                    ? (() => {
                        const m: any = clinicMembers.find((cm: any) => cm.doctor_id === a.referentDoctorId)
                        const p = m?.doctors?.profiles
                        return p ? `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() : ''
                      })()
                    : ''
                  const photoBg = i % 2 === 0 ? 'bg-sage-100' : 'bg-moss-100'
                  return (
                    <Link key={a.id} to={`/animal/${a.id}`}
                      className="relative block rounded-2xl overflow-hidden border border-sand-200 hover:shadow-md hover:-translate-y-0.5 transition-all group animate-rise-in"
                      style={{ aspectRatio: '3 / 4', animationDelay: `${i * 40}ms` }}>
                      <div className={`absolute inset-0 flex items-center justify-center ${photoBg}`}>
                        {a.avatar_url
                          ? <img src={a.avatar_url} alt={a.name} className="w-full h-full object-cover" loading="lazy" />
                          : <span className="text-5xl">{SPECIES_EMOJI[a.species] ?? '🐾'}</span>
                        }
                      </div>
                      {isColleaguePatient && (
                        <span className="absolute top-1.5 right-1.5 text-[8px] font-bold px-1.5 py-0.5 rounded-full shadow-sm bg-amber-100 text-amber-700"
                          title={referentName ? `Suivi par ${referentName}` : 'Suivi par un confrère'}>
                          🤝
                        </span>
                      )}
                      <div className="absolute inset-x-0 bottom-0 px-2 pt-6 pb-1.5"
                        style={{ background: 'linear-gradient(transparent, rgba(15,31,23,.6))' }}>
                        <p className="font-serif font-semibold text-[12px] text-white truncate">{a.name}</p>
                        <p className="text-[10px] text-white/85 truncate">{a.ownerName}</p>
                        {a.ownerAppointmentCount > 0 && (
                          <p className="text-[9px] text-white/65 truncate mt-0.5">
                            {a.ownerAppointmentCount} RDV · {formatInTimeZone(new Date(a.ownerLastAppointmentAt), PARIS_TZ, 'd MMM', { locale: fr })}
                          </p>
                        )}
                      </div>
                    </Link>
                  )
                })}
              </div>
            )}

            {/* Dossiers reçus en référence : accès limité à UN animal via
                un partage explicite (migration 105), pas via un lien
                cabinet/RDV — séparé de la galerie ci-dessus pour ne pas
                laisser croire à un accès plus large qu'il ne l'est. */}
            {receivedReferrals.length > 0 && (
              <div className="mt-8">
                <h3 className="text-sm font-semibold text-gray-900 mb-1">🤝 Dossiers reçus en référence</h3>
                <p className="text-xs text-gray-500 mb-3">Un confrère vous a transmis ces dossiers, avec l'accord du propriétaire.</p>
                <div className="space-y-2">
                  {receivedReferrals.map((r: any) => {
                    const a = r.animals
                    const rd = r.referring_doctor?.profiles
                    return (
                      <Link key={r.id} to={`/animal/${a?.id}`}
                        className="flex items-center gap-3 p-3 rounded-xl border border-gray-100 hover:bg-sage-50 transition-colors">
                        <div className="w-10 h-10 rounded-xl bg-sage-100 flex items-center justify-center text-lg overflow-hidden flex-shrink-0">
                          {a?.avatar_url ? <img src={a.avatar_url} className="w-full h-full object-cover" alt="" loading="lazy" /> : (SPECIES_EMOJI[a?.species] ?? '🐾')}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-gray-900">{a?.name}</p>
                          <p className="text-xs text-gray-500 truncate">Transmis par {rd?.first_name} {rd?.last_name}{r.reason ? ` — ${r.reason}` : ''}</p>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── TARIFS ── */}
        {tab === 'tarifs' && !isTabLocked('tarifs', hasPro) && (
          <div className="max-w-2xl animate-rise-in">
            <Link to="/dashboard/doctor?tab=home"
              className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-sage-600 transition-colors mb-4">
              ← Mon espace
            </Link>
            {/* En cabinet */}
            {clinic ? (
              <>
                <div className="flex items-center justify-between mb-6">
                  <div>
                    <h2 className="text-xl font-bold text-gray-900">Tarifs du cabinet</h2>
                    <p className="text-sm text-gray-500 mt-1">
                      Chaque praticien de <strong>{clinic.name}</strong> inscrit ses propres tarifs
                    </p>
                  </div>
                  <button onClick={() => setAddingService(true)} className="btn-primary text-sm px-4 py-2">
                    + Ajouter mon tarif
                  </button>
                </div>

                {addingService && (
                  <div className="bg-sage-50 border border-sage-200 rounded-2xl p-5 mb-4">
                    <h3 className="font-semibold text-sm text-gray-800 mb-3">Nouvelle prestation</h3>
                    <div className="grid grid-cols-3 gap-3 mb-3">
                      <input className="input col-span-3" placeholder={`Nom (ex: ${servicePlaceholderExample})`} value={newService.name}
                        onChange={e => setNewService(s => ({ ...s, name: e.target.value }))} />
                      <input className="input" placeholder="Prix (€)" type="number" value={newService.price}
                        onChange={e => setNewService(s => ({ ...s, price: e.target.value }))} />
                      <input className="input col-span-2" placeholder={newService.billingUnit === 'prestation' ? 'Durée (ex: 30 min)' : 'Précisions (facultatif)'} value={newService.duration}
                        onChange={e => setNewService(s => ({ ...s, duration: e.target.value }))} />
                      <div className="col-span-3">
                        <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="service-billing-unit">Ce tarif est facturé</label>
                        <select id="service-billing-unit" className="input" value={newService.billingUnit}
                          onChange={e => setNewService(s => ({ ...s, billingUnit: e.target.value as BillingUnit }))}>
                          {(Object.keys(BILLING_UNIT_LABEL) as BillingUnit[]).map(u => <option key={u} value={u}>{BILLING_UNIT_LABEL[u]}</option>)}
                        </select>
                        {newService.billingUnit !== 'prestation' && (
                          <p className="text-xs text-gray-500 mt-1">
                            Les clients réservent ce tarif de date à date (séjour). Réglez votre capacité d&apos;accueil dans l&apos;onglet Séjours.
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button onClick={async () => {
                        if (!newService.name) return
                        await addClinicService.mutateAsync({
                          clinicId: clinic.id,
                          name: newService.name,
                          price: newService.price ? Number(newService.price) : null,
                          duration: newService.duration,
                          billingUnit: newService.billingUnit,
                        })
                        setNewService({ name: '', price: '', duration: '', billingUnit: 'prestation' })
                        setAddingService(false)
                      }} className="btn-primary text-sm px-4 py-2">Ajouter</button>
                      <button onClick={() => setAddingService(false)} className="btn-secondary text-sm px-4 py-2">Annuler</button>
                    </div>
                  </div>
                )}

                {servicesByDoctor.length === 0 ? (
                  <div className="bg-white rounded-2xl p-10 text-center border border-gray-100">
                    <p className="text-3xl mb-3">💰</p>
                    <p className="text-gray-500 text-sm">Aucune prestation renseignée pour ce cabinet.</p>
                  </div>
                ) : (
                  // Tableau structuré, lignes alternées — option choisie par
                  // Anaïs le 07/09/2026 parmi plusieurs propositions.
                  <div className="space-y-5">
                    {servicesByDoctor.map(group => (
                      <div key={group.doctorId} className="card overflow-hidden">
                        <div className="px-5 pt-4 pb-1">
                          <p className="font-semibold text-gray-900">{group.name}</p>
                          {group.specialty && <p className="text-xs text-gray-400">{group.specialty}</p>}
                        </div>
                        <div className="pb-2">
                        <table className="w-full text-sm mt-2">
                          <thead>
                            <tr className="text-[10px] font-bold uppercase tracking-wide text-gray-400">
                              <td className="px-5 py-1.5">Prestation</td>
                              <td className="px-3 py-1.5">Durée</td>
                              <td className="px-3 py-1.5 text-right">Prix</td>
                              <td className="w-10"></td>
                            </tr>
                          </thead>
                          <tbody>
                            {group.services.map((service: any, i: number) => (
                              <tr key={service.id} className={i % 2 === 1 ? 'bg-sage-50/60' : ''}>
                                <td className="px-5 py-2.5 text-gray-800">{service.name}</td>
                                <td className="px-3 py-2.5 text-gray-400 text-xs whitespace-nowrap">{service.duration}</td>
                                <td className="px-3 py-2.5 text-right font-bold text-sage-600 whitespace-nowrap">
                                  {service.price !== null ? formatServicePrice(service) : 'Sur devis'}
                                </td>
                                <td className="px-2 py-2.5 text-right">
                                  {(group.doctorId === doctor?.id || isClinicAdmin) && (
                                    confirmDeleteServiceId === service.id ? (
                                      <span className="flex items-center gap-2 text-xs whitespace-nowrap">
                                        <button
                                          onClick={() => { deleteClinicService.mutate({ id: service.id, clinicId: clinic.id }); setConfirmDeleteServiceId(null) }}
                                          className="text-red-500 hover:underline font-semibold">
                                          Supprimer
                                        </button>
                                        <button onClick={() => setConfirmDeleteServiceId(null)} className="text-gray-400 hover:underline">
                                          Annuler
                                        </button>
                                      </span>
                                    ) : (
                                      <button onClick={() => setConfirmDeleteServiceId(service.id)}
                                        className="text-gray-300 hover:text-red-400 transition-colors text-lg">✕</button>
                                    )
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              /* Pas en cabinet — tarifs personnels */
              <>
                <div className="flex items-center justify-between mb-6">
                  <div>
                    <h2 className="text-xl font-bold text-gray-900">Mes tarifs</h2>
                    <p className="text-sm text-gray-500 mt-1">Gérez vos prestations et leurs prix</p>
                  </div>
                  <button onClick={() => setAddingService(true)} className="btn-primary text-sm px-4 py-2">
                    + Ajouter une prestation
                  </button>
                </div>

                {addingService && (
                  <div className="bg-sage-50 border border-sage-200 rounded-2xl p-5 mb-4">
                    <h3 className="font-semibold text-sm text-gray-800 mb-3">Nouvelle prestation</h3>
                    <div className="grid grid-cols-3 gap-3 mb-3">
                      <input className="input col-span-3" placeholder={`Nom (ex: ${servicePlaceholderExample})`} value={newService.name}
                        onChange={e => setNewService(s => ({ ...s, name: e.target.value }))} />
                      <input className="input" placeholder="Prix (€)" type="number" value={newService.price}
                        onChange={e => setNewService(s => ({ ...s, price: e.target.value }))} />
                      <input className="input col-span-2" placeholder={newService.billingUnit === 'prestation' ? 'Durée (ex: 30 min)' : 'Précisions (facultatif)'} value={newService.duration}
                        onChange={e => setNewService(s => ({ ...s, duration: e.target.value }))} />
                      <div className="col-span-3">
                        <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="service-billing-unit">Ce tarif est facturé</label>
                        <select id="service-billing-unit" className="input" value={newService.billingUnit}
                          onChange={e => setNewService(s => ({ ...s, billingUnit: e.target.value as BillingUnit }))}>
                          {(Object.keys(BILLING_UNIT_LABEL) as BillingUnit[]).map(u => <option key={u} value={u}>{BILLING_UNIT_LABEL[u]}</option>)}
                        </select>
                        {newService.billingUnit !== 'prestation' && (
                          <p className="text-xs text-gray-500 mt-1">
                            Les clients réservent ce tarif de date à date (séjour). Réglez votre capacité d&apos;accueil dans l&apos;onglet Séjours.
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button onClick={async () => {
                        if (!newService.name || !doctor) return
                        await addDoctorService.mutateAsync({
                          doctorId: doctor.id,
                          name: newService.name,
                          price: newService.price ? Number(newService.price) : null,
                          duration: newService.duration,
                          billingUnit: newService.billingUnit,
                        })
                        setNewService({ name: '', price: '', duration: '', billingUnit: 'prestation' })
                        setAddingService(false)
                      }} className="btn-primary text-sm px-4 py-2">Ajouter</button>
                      <button onClick={() => setAddingService(false)} className="btn-secondary text-sm px-4 py-2">Annuler</button>
                    </div>
                  </div>
                )}

                {doctorServices.length === 0 ? (
                  <div className="bg-white rounded-2xl p-10 text-center border border-gray-100">
                    <p className="text-3xl mb-3">💰</p>
                    <p className="text-gray-500 text-sm">Aucune prestation renseignée.</p>
                  </div>
                ) : (
                  // Tableau structuré, lignes alternées — option choisie par
                  // Anaïs le 07/09/2026 parmi plusieurs propositions.
                  <div className="card overflow-hidden">
                    <div className="pb-2">
                    <table className="w-full text-sm mt-3">
                      <thead>
                        <tr className="text-[10px] font-bold uppercase tracking-wide text-gray-400">
                          <td className="px-5 py-1.5">Prestation</td>
                          <td className="px-3 py-1.5">Durée</td>
                          <td className="px-3 py-1.5 text-right">Prix</td>
                          <td className="w-10"></td>
                        </tr>
                      </thead>
                      <tbody>
                        {doctorServices.map((service: any, i: number) => (
                          <tr key={service.id} className={i % 2 === 1 ? 'bg-sage-50/60' : ''}>
                            <td className="px-5 py-2.5 text-gray-800">{service.name}</td>
                            <td className="px-3 py-2.5 text-gray-400 text-xs whitespace-nowrap">{service.duration}</td>
                            <td className="px-3 py-2.5 text-right font-bold text-sage-600 whitespace-nowrap">
                              {service.price !== null ? formatServicePrice(service) : 'Sur devis'}
                            </td>
                            <td className="px-2 py-2.5 text-right">
                              <button onClick={() => doctor && deleteDoctorService.mutate({ id: service.id, doctorId: doctor.id })}
                                className="text-gray-300 hover:text-red-400 transition-colors text-lg">✕</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ── RDV (+ disponibilités en bas de page) ── */}
        {tab === 'disponibilites' && !isTabLocked('disponibilites', hasPro) && (
          <div className="max-w-3xl animate-rise-in">
            <Link to="/dashboard/doctor?tab=home"
              className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-sage-600 transition-colors mb-4">
              ← Mon espace
            </Link>
            <div className="mb-6">
              <h2 className="text-xl font-bold text-gray-900">Rendez-vous</h2>
            </div>

            {/* Mini calendrier */}
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 mb-5">
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm font-semibold text-gray-700">
                  Semaine du {formatInTimeZone(weekStart, PARIS_TZ, 'd MMM', { locale: fr })}
                </span>
                <div className="flex gap-1">
                  <button onClick={() => setAgendaWeekOffset(o => o - 1)}
                    className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 text-lg leading-none">‹</button>
                  <button onClick={() => setAgendaWeekOffset(o => o + 1)}
                    className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 text-lg leading-none">›</button>
                </div>
              </div>
              <div className="grid grid-cols-7 gap-1">
                {weekDays.map(day => {
                  const dayKey = parisDateKey(day)
                  const dayAppts = appointments.filter(a => parisDateKey(new Date(a.start_at)) === dayKey)
                  const isToday    = dayKey === todayKey
                  const isSelected = !!selectedDay && dayKey === parisDateKey(selectedDay)
                  return (
                    <button key={day.toISOString()} type="button"
                      onClick={() => setSelectedDay(d => d && parisDateKey(d) === dayKey ? null : day)}
                      className={`p-2 rounded-xl text-center text-xs transition-colors cursor-pointer
                        ${isToday ? 'bg-sage-500 text-white' : isSelected ? 'bg-sage-100 text-sage-700 ring-2 ring-sage-400' : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>
                      <p className="font-medium mb-1">{formatInTimeZone(day, PARIS_TZ, 'EEE', { locale: fr })}</p>
                      <p>{formatInTimeZone(day, PARIS_TZ, 'd')}</p>
                      {dayAppts.length > 0 && (
                        <div className={`w-1.5 h-1.5 rounded-full mx-auto mt-1.5
                          ${isToday ? 'bg-white' : 'bg-sage-400'}`} />
                      )}
                    </button>
                  )
                })}
              </div>
              {selectedDay && (
                <p className="text-xs text-sage-600 mt-2">
                  Rendez-vous du {formatInTimeZone(selectedDay, PARIS_TZ, "EEEE d MMMM", { locale: fr })}
                  <button onClick={() => setSelectedDay(null)} className="ml-2 text-gray-400 hover:underline">Réinitialiser</button>
                </p>
              )}
            </div>

            {/* Liste RDV */}
            <div className="mb-10">
              <div className="flex gap-1 p-1 bg-gray-100 rounded-xl mb-4 w-fit">
                {(['today', 'week', 'all'] as const).map(t => (
                  <button key={t} onClick={() => { setApptTab(t); setSelectedDay(null) }}
                    className={`px-4 py-1.5 text-xs font-medium rounded-lg transition-colors
                      ${!selectedDay && apptTab === t ? 'bg-white text-sage-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                    {t === 'today' ? "Aujourd'hui" : t === 'week' ? 'Semaine' : 'Tous'}
                  </button>
                ))}
              </div>
              {isLoading ? (
                <div className="space-y-3">
                  {[...Array(3)].map((_, i) => <div key={i} className="bg-white rounded-2xl h-20 animate-pulse border border-gray-100" />)}
                </div>
              ) : displayAppts.length === 0 ? (
                <div className="bg-white rounded-2xl p-10 text-center border border-gray-100">
                  <p className="text-3xl mb-3">📭</p>
                  <p className="text-gray-500 text-sm">Aucun rendez-vous pour cette période.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {displayAppts.map(a => <AppointmentCard key={a.id} appointment={a as any} showPatient />)}
                </div>
              )}
            </div>

            {/* Disponibilités : repoussées tout en bas de la page RDV,
                plutôt qu'un onglet séparé — demandé le 14/08/2026. */}
            <div className="mb-4 pt-6 border-t border-gray-100">
              <h2 className="text-xl font-bold text-gray-900">🗓️ Mes disponibilités</h2>
            </div>

            {/* Sous-onglets */}
            <div className="flex gap-1 p-1 bg-gray-100 rounded-xl mb-6 w-fit">
              {([
                { id: 'personal', label: '📅 Mes disponibilités' },
                { id: 'shared',   label: '🏥 Agenda partagé' },
              ] as const).map(t => (
                <button key={t.id} onClick={() => setDispoTab(t.id)}
                  className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors
                    ${dispoTab === t.id ? 'bg-white text-sage-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                  {t.label}
                </button>
              ))}
            </div>

            {/* Mes disponibilités personnelles */}
            {dispoTab === 'personal' && (
              <div>
                <div className="flex justify-end mb-4">
                  <button onClick={() => { setShowAddSlot(true); setSlotError('') }} className="btn-primary text-sm px-4 py-2">
                    + Ajouter des horaires
                  </button>
                </div>

                {showAddSlot && (
                  <div className="bg-white rounded-2xl p-5 mb-4 border-2 border-sage-200">
                    <h3 className="font-semibold text-sm text-gray-800 mb-1">Nouveaux horaires</h3>
                    <p className="text-xs text-gray-500 mb-4">
                      Cochez les jours concernés, puis indiquez une ou plusieurs plages (par exemple 8h–12h et 14h–18h pour fermer à midi).
                    </p>

                    <p className="block text-xs text-gray-500 mb-2">Jours</p>
                    <div className="flex flex-wrap gap-2" role="group" aria-label="Jours concernés">
                      {WEEK_ORDER.map(d => {
                        const on = slotDays.includes(d)
                        return (
                          <button
                            key={d}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setSlotDays(cur => on ? cur.filter(x => x !== d) : [...cur, d])}
                            className={`text-sm px-3 py-1.5 rounded-full border transition-colors capitalize ${on ? 'bg-sage-600 text-white border-sage-600' : 'bg-white text-gray-600 border-gray-200 hover:border-sage-300'}`}
                          >
                            {DAY_NAMES[d].slice(0, 3)}.
                          </button>
                        )
                      })}
                      <button type="button" onClick={() => setSlotDays([...WEEKDAYS])} className="text-xs text-sage-600 underline px-2">
                        Lundi → vendredi
                      </button>
                    </div>

                    <p className="block text-xs text-gray-500 mt-4 mb-2">Plages horaires</p>
                    <div className="space-y-2">
                      {slotRanges.map((range, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <input type="time" aria-label={`Début de la plage ${idx + 1}`} className="input text-sm" value={range.start_time}
                            onChange={e => setSlotRanges(rs => rs.map((x, i) => i === idx ? { ...x, start_time: e.target.value } : x))} />
                          <span className="text-gray-400 text-sm">à</span>
                          <input type="time" aria-label={`Fin de la plage ${idx + 1}`} className="input text-sm" value={range.end_time}
                            onChange={e => setSlotRanges(rs => rs.map((x, i) => i === idx ? { ...x, end_time: e.target.value } : x))} />
                          {slotRanges.length > 1 && (
                            <button type="button" aria-label={`Retirer la plage ${idx + 1}`}
                              onClick={() => setSlotRanges(rs => rs.filter((_, i) => i !== idx))}
                              className="text-gray-400 hover:text-red-500 transition-colors px-1">✕</button>
                          )}
                        </div>
                      ))}
                    </div>
                    {suggestNextRange(slotRanges) && (
                      <button type="button" onClick={() => setSlotRanges(rs => { const next = suggestNextRange(rs); return next ? [...rs, next] : rs })}
                        className="text-sm text-sage-600 underline mt-3">
                        + Ajouter une plage (pause de midi, après-midi…)
                      </button>
                    )}

                    {slotError && <p className="text-red-500 text-sm mt-3">{slotError}</p>}
                    {slotDays.length > 0 && <p className="text-xs text-gray-500 mt-3">{describeAddition(slotDays, slotRanges)}</p>}
                    <div className="flex gap-2 mt-4">
                      <button onClick={async () => {
                        if (!doctor?.id) return
                        if (slotDays.length === 0) { setSlotError('Cochez au moins un jour.'); return }
                        const rangesError = validateRanges(slotRanges)
                        if (rangesError) { setSlotError(rangesError); return }
                        const conflict = findConflict(slotDays, slotRanges, availabilities as any)
                        if (conflict) { setSlotError(conflict); return }
                        setSlotError('')
                        try {
                          await createAvailabilities.mutateAsync({
                            doctorId: doctor.id,
                            rows: buildAvailabilityRows(doctor.id, slotDays, slotRanges),
                          })
                          setShowAddSlot(false)
                          setSlotDays([1])
                          setSlotRanges([{ start_time: '09:00', end_time: '18:00' }])
                        } catch (e: any) {
                          setSlotError(e.message ?? "Erreur lors de l'ajout des horaires.")
                        }
                      }} disabled={createAvailabilities.isPending} className="btn-primary text-sm px-4 py-2">
                        {createAvailabilities.isPending ? 'Ajout...' : 'Ajouter'}
                      </button>
                      <button onClick={() => setShowAddSlot(false)} className="btn-secondary text-sm px-4 py-2">Annuler</button>
                    </div>
                  </div>
                )}

                {availabilities.length === 0 && !showAddSlot ? (
                  <div className="bg-white rounded-2xl p-10 text-center border border-gray-100">
                    <p className="text-3xl mb-3">🗓️</p>
                    <p className="text-gray-500 text-sm">Vous n'avez pas encore renseigné vos disponibilités.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {DAYS.map((day, i) => {
                      const slots = availabilities.filter((a: any) => a.day_of_week === (i + 1) % 7).sort((a: any, b: any) => String(a.start_time).localeCompare(String(b.start_time)))
                      return (
                        <div key={day} className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100 flex items-center justify-between">
                          <span className="font-medium text-gray-700 w-24">{day}</span>
                          <div className="flex-1 flex flex-wrap gap-2">
                            {slots.length === 0 ? (
                              <span className="text-sm text-gray-400">Indisponible</span>
                            ) : slots.map((s: any) => (
                              <span key={s.id} className="inline-flex items-center gap-1 bg-sage-50 text-sage-700 text-xs px-3 py-1 rounded-full">
                                {s.start_time.slice(0, 5)} – {s.end_time.slice(0, 5)}
                                <button
                                  onClick={() => deleteAvailability.mutate({ id: s.id, doctorId: doctor!.id })}
                                  className="text-sage-400 hover:text-red-500 transition-colors ml-1">✕</button>
                              </span>
                            ))}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* Congés / indisponibilités */}
                <div className="mt-8">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h3 className="font-semibold text-gray-900">🌴 Congés & indisponibilités</h3>
                      <p className="text-xs text-gray-500 mt-0.5">
                        Gelez une période précise (vacances, formation...) : aucun créneau ne sera proposé aux patients sur ces dates.
                      </p>
                    </div>
                    <button onClick={() => { setShowAddBlocked(true); setBlockedError('') }} className="btn-secondary text-sm px-4 py-2 flex-shrink-0 ml-3">
                      + Ajouter une période
                    </button>
                  </div>

                  {showAddBlocked && (
                    <div className="bg-white rounded-2xl p-5 mb-4 border-2 border-sage-200">
                      <h4 className="font-semibold text-sm text-gray-800 mb-3">Nouvelle période d'indisponibilité</h4>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-gray-500 mb-1">Du</label>
                          <input type="date" className="input text-sm" value={blockedForm.start_date}
                            onChange={e => setBlockedForm(f => ({ ...f, start_date: e.target.value }))} />
                        </div>
                        <div>
                          <label className="block text-xs text-gray-500 mb-1">Au</label>
                          <input type="date" className="input text-sm" value={blockedForm.end_date}
                            onChange={e => setBlockedForm(f => ({ ...f, end_date: e.target.value }))} />
                        </div>
                      </div>
                      <div className="mt-3">
                        <label className="block text-xs text-gray-500 mb-1">Motif (facultatif)</label>
                        <input className="input text-sm" value={blockedForm.reason}
                          onChange={e => setBlockedForm(f => ({ ...f, reason: e.target.value }))}
                          placeholder="Ex: Vacances, formation..." />
                      </div>
                      {blockedError && <p className="text-red-500 text-sm mt-3">{blockedError}</p>}
                      <div className="flex gap-2 mt-4">
                        <button onClick={async () => {
                          if (!doctor?.id) return
                          if (!blockedForm.start_date || !blockedForm.end_date) {
                            setBlockedError('Merci de renseigner les deux dates.')
                            return
                          }
                          if (blockedForm.start_date > blockedForm.end_date) {
                            setBlockedError('La date de fin doit être après la date de début.')
                            return
                          }
                          setBlockedError('')
                          try {
                            // Ancré sur Europe/Paris (voir src/lib/parisTime.ts), pas
                            // sur le fuseau local de l'appareil du praticien — sinon
                            // un congé posé en voyage se décale par rapport aux
                            // vraies dates parisiennes voulues (même bug que la
                            // réservation patient, corrigé le 19/09/2026).
                            const start = parisTimeToUtc(blockedForm.start_date, '00:00:00')
                            const end = parisTimeToUtc(blockedForm.end_date, '23:59:59.999')
                            await createBlockedSlot.mutateAsync({
                              doctor_id: doctor.id,
                              start_at: start.toISOString(),
                              end_at: end.toISOString(),
                              reason: blockedForm.reason || undefined,
                            })
                            setShowAddBlocked(false)
                            setBlockedForm({ start_date: '', end_date: '', reason: '' })
                          } catch (e: any) {
                            setBlockedError(e.message ?? "Erreur lors de l'ajout de la période.")
                          }
                        }} disabled={createBlockedSlot.isPending} className="btn-primary text-sm px-4 py-2">
                          {createBlockedSlot.isPending ? 'Ajout...' : 'Ajouter'}
                        </button>
                        <button onClick={() => setShowAddBlocked(false)} className="btn-secondary text-sm px-4 py-2">Annuler</button>
                      </div>
                    </div>
                  )}

                  {blockedSlots.length === 0 ? (
                    <p className="text-sm text-gray-400">Aucune période d'indisponibilité programmée.</p>
                  ) : (
                    <div className="space-y-2">
                      {blockedSlots.map((b: any) => (
                        <div key={b.id} className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 flex items-center justify-between">
                          <div>
                            <p className="text-sm font-medium text-gray-700">
                              {formatInTimeZone(new Date(b.start_at), PARIS_TZ, 'd MMM yyyy', { locale: fr })} → {formatInTimeZone(new Date(b.end_at), PARIS_TZ, 'd MMM yyyy', { locale: fr })}
                            </p>
                            {b.reason && <p className="text-xs text-gray-400 mt-0.5">{b.reason}</p>}
                          </div>
                          {confirmDeleteBlockedSlotId === b.id ? (
                            <div className="flex items-center gap-2 flex-shrink-0 ml-3">
                              <button
                                onClick={() => { deleteBlockedSlot.mutate({ id: b.id, doctorId: doctor!.id }); setConfirmDeleteBlockedSlotId(null) }}
                                className="text-xs text-red-600 font-semibold hover:underline">Confirmer ?</button>
                              <button onClick={() => setConfirmDeleteBlockedSlotId(null)} className="text-xs text-gray-400 hover:underline">Non</button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setConfirmDeleteBlockedSlotId(b.id)}
                              className="text-xs text-red-400 hover:text-red-500 flex-shrink-0 ml-3">Supprimer</button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Agenda partagé */}
            {dispoTab === 'shared' && (
              <>
                {/* Pas encore dans un cabinet */}
                {!clinic && clinicMode === 'none' && (
                  <div className="bg-white rounded-2xl p-10 text-center border border-gray-100">
                    <p className="text-3xl mb-3">🏥</p>
                    <p className="text-gray-700 font-medium mb-1">Vous n'êtes dans aucun cabinet</p>
                    <p className="text-gray-400 text-sm mb-6">Créez un cabinet ou rejoignez-en un avec un code d'invitation.</p>
                    <div className="flex gap-3 justify-center">
                      <button onClick={() => setClinicMode('create')} className="btn-primary text-sm px-5 py-2">
                        Créer un cabinet
                      </button>
                      <button onClick={() => setClinicMode('join')} className="btn-secondary text-sm px-5 py-2">
                        Rejoindre un cabinet
                      </button>
                    </div>
                  </div>
                )}

                {/* Formulaire créer */}
                {!clinic && clinicMode === 'create' && (
                  <div className="bg-white rounded-2xl p-6 border border-gray-100 shadow-sm max-w-md">
                    <h3 className="font-semibold text-gray-900 mb-4">Créer un cabinet</h3>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Nom du cabinet</label>
                        <input className="input" placeholder="Cabinet vétérinaire du Parc"
                          value={clinicForm.name} onChange={e => setClinicForm(f => ({ ...f, name: e.target.value }))} />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Ville</label>
                        <input className="input" placeholder="Paris"
                          value={clinicForm.city} onChange={e => setClinicForm(f => ({ ...f, city: e.target.value }))} />
                      </div>
                      {clinicError && <p className="text-red-500 text-sm">{clinicError}</p>}
                      <div className="flex gap-2 pt-2">
                        <button onClick={async () => {
                          if (!clinicForm.name || !doctor?.id) return
                          setClinicError('')
                          try {
                            await createClinic.mutateAsync({ name: clinicForm.name, city: clinicForm.city, doctorId: doctor.id })
                            setClinicMode('none')
                          } catch (e: any) { setClinicError(e.message ?? 'Erreur lors de la création') }
                        }} className="btn-primary text-sm px-4 py-2" disabled={createClinic.isPending}>
                          {createClinic.isPending ? 'Création...' : 'Créer'}
                        </button>
                        <button onClick={() => setClinicMode('none')} className="btn-secondary text-sm px-4 py-2">Annuler</button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Formulaire rejoindre */}
                {!clinic && clinicMode === 'join' && (
                  <div className="bg-white rounded-2xl p-6 border border-gray-100 shadow-sm max-w-md">
                    <h3 className="font-semibold text-gray-900 mb-4">Rejoindre un cabinet</h3>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Code d'invitation</label>
                        <input className="input uppercase tracking-widest" placeholder="EX: AB12CD34"
                          value={inviteCode} onChange={e => setInviteCode(e.target.value)} />
                      </div>
                      {clinicError && <p className="text-red-500 text-sm">{clinicError}</p>}
                      <div className="flex gap-2 pt-2">
                        <button onClick={async () => {
                          if (!inviteCode || !doctor?.id) return
                          try {
                            await joinClinic.mutateAsync({ inviteCode, doctorId: doctor.id })
                            setClinicMode('none')
                          } catch (e: any) { setClinicError(e.message) }
                        }} className="btn-primary text-sm px-4 py-2" disabled={joinClinic.isPending}>
                          {joinClinic.isPending ? 'Recherche...' : 'Rejoindre'}
                        </button>
                        <button onClick={() => setClinicMode('none')} className="btn-secondary text-sm px-4 py-2">Annuler</button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Cabinet existant — infos/membres/secrétariat déplacés dans
                    l'onglet dédié "Mon cabinet" (retour d'Anaïs du
                    07/09/2026) ; seul le calendrier partagé reste ici, à sa
                    place naturelle avec le reste des RDV. */}
                {clinic && (
                  <div className="space-y-5">
                    <Link to="/dashboard/doctor?tab=cabinet"
                      className="flex items-center justify-between bg-white rounded-2xl p-4 shadow-sm border border-gray-100 hover:bg-gray-50 transition-colors">
                      <span className="text-sm font-medium text-gray-800">🏥 {clinic.name}</span>
                      <span className="text-sm text-sage-600">Gérer mon cabinet →</span>
                    </Link>

                    {/* Sélecteur de jour */}
                    <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="font-semibold text-gray-900">Calendrier du cabinet</h3>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <button onClick={() => setCalendarWeekOffset(w => w - 1)}
                            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500">‹</button>
                          <span className="text-xs text-gray-500 min-w-[130px] text-center">
                            {formatInTimeZone(calendarWeekDays[0], PARIS_TZ, 'd MMM', { locale: fr })} – {formatInTimeZone(calendarWeekDays[6], PARIS_TZ, 'd MMM yyyy', { locale: fr })}
                          </span>
                          <button onClick={() => setCalendarWeekOffset(w => w + 1)}
                            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500">›</button>
                          {calendarWeekOffset !== 0 && (
                            <button onClick={() => { setCalendarWeekOffset(0); setSelectedCalendarDay(parisTimeToUtc(parisDateKey(), '00:00:00')) }}
                              className="text-xs text-sage-600 hover:underline ml-1">Aujourd'hui</button>
                          )}
                        </div>
                      </div>
                      {clinicApptsError && (
                        <p className="text-red-500 text-xs mb-3">
                          Erreur de chargement des RDV du cabinet : {(clinicApptsError as any).message}
                        </p>
                      )}
                      <div className="grid grid-cols-7 gap-1.5">
                        {calendarWeekDays.map(d => {
                          const dKey = parisDateKey(d)
                          const dayStart = parisTimeToUtc(dKey, '00:00:00')
                          const dayEnd = parisTimeToUtc(dKey, '23:59:59.999')
                          const anyoneOnLeave = clinicBlockedAll.some((b: any) =>
                            new Date(b.start_at) <= dayEnd && new Date(b.end_at) >= dayStart
                          )
                          const isSelected = dKey === parisDateKey(selectedCalendarDay)
                          return (
                            <button key={d.toISOString()} onClick={() => setSelectedCalendarDay(d)}
                              className={`rounded-xl py-2 text-xs font-medium transition-colors relative
                                ${isSelected ? 'bg-sage-500 text-white' : dKey === parisDateKey() ? 'bg-sage-50 text-sage-600 hover:bg-sage-100' : 'text-gray-500 hover:bg-gray-50'}`}>
                              <div>{formatInTimeZone(d, PARIS_TZ, 'EEE', { locale: fr })}</div>
                              <div className={`font-normal ${isSelected ? 'text-sage-100' : 'text-gray-400'}`}>{formatInTimeZone(d, PARIS_TZ, 'd')}</div>
                              {anyoneOnLeave && <span className="absolute top-1 right-1.5 text-[10px]">🌴</span>}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Calendrier horaire du jour sélectionné : tous les
                        créneaux, un praticien par colonne, RDV positionnés
                        à leur heure. */}
                    <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100 overflow-x-auto">
                      <h3 className="font-semibold text-gray-900 mb-4">
                        {formatInTimeZone(selectedCalendarDay, PARIS_TZ, 'EEEE d MMMM', { locale: fr })}
                      </h3>
                      {(() => {
                        const selectedDayKey = parisDateKey(selectedCalendarDay)
                        const dayOfWeek = parisDayOfWeek(selectedDayKey)
                        const dayStart = parisTimeToUtc(selectedDayKey, '00:00:00')
                        const dayEnd = parisTimeToUtc(selectedDayKey, '23:59:59.999')
                        const toMinutes = (t: string) => { const [h, mi] = t.split(':').map(Number); return h * 60 + mi }
                        const minutesOfDay = parisMinutesOfDay

                        const daySlotsAll = clinicAvailabilities.filter((av: any) => av.day_of_week === dayOfWeek)
                        const dayApptsAll = clinicAppts.filter((a: any) =>
                          parisDateKey(new Date(a.start_at)) === selectedDayKey && a.status !== 'cancelled'
                        )
                        const bounds = [
                          ...daySlotsAll.map((s: any) => toMinutes(s.start_time)),
                          ...daySlotsAll.map((s: any) => toMinutes(s.end_time)),
                          ...dayApptsAll.flatMap((a: any) => [minutesOfDay(new Date(a.start_at)), minutesOfDay(new Date(a.end_at))]),
                        ]
                        const gridStart = bounds.length > 0 ? Math.floor(Math.min(...bounds) / 30) * 30 : 8 * 60
                        const gridEnd   = bounds.length > 0 ? Math.ceil(Math.max(...bounds) / 30) * 30 : 19 * 60
                        const timeSlots: number[] = []
                        for (let t = gridStart; t < gridEnd; t += 30) timeSlots.push(t)

                        if (clinicMembers.length === 0) {
                          return <p className="text-sm text-gray-400 text-center py-6">Aucun membre dans le cabinet.</p>
                        }

                        return (
                          <table className="w-full text-xs border-collapse min-w-[560px]">
                            <thead>
                              <tr>
                                <th className="text-left text-gray-400 font-medium pb-2 pr-2 w-14">Heure</th>
                                {clinicMembers.map((m: any) => (
                                  <th key={m.id} className="text-center text-gray-600 font-medium pb-2 px-1">
                                    {`${m.doctors?.profiles?.first_name ?? ''} ${m.doctors?.profiles?.last_name ?? ''}`.trim()}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {timeSlots.map(t => (
                                <tr key={t} className="border-t border-gray-50">
                                  <td className="py-1 pr-2 text-gray-400 align-top whitespace-nowrap">
                                    {String(Math.floor(t / 60)).padStart(2, '0')}:{String(t % 60).padStart(2, '0')}
                                  </td>
                                  {clinicMembers.map((m: any) => {
                                    const onLeave = clinicBlockedAll.some((b: any) =>
                                      b.doctor_id === m.doctor_id &&
                                      new Date(b.start_at) <= dayEnd && new Date(b.end_at) >= dayStart
                                    )
                                    const memberSlots = daySlotsAll.filter((av: any) => av.doctor_id === m.doctor_id)
                                    const inHours = memberSlots.some((s: any) => t >= toMinutes(s.start_time) && t < toMinutes(s.end_time))
                                    const appt = dayApptsAll.find((a: any) => {
                                      if (a.doctor_id !== m.doctor_id) return false
                                      const s = minutesOfDay(new Date(a.start_at))
                                      const e = minutesOfDay(new Date(a.end_at))
                                      return t < e && t + 30 > s
                                    })
                                    const apptStartsHere = appt && minutesOfDay(new Date(appt.start_at)) >= t && minutesOfDay(new Date(appt.start_at)) < t + 30

                                    if (onLeave) {
                                      return (
                                        <td key={m.id} className="py-1 px-1 text-center bg-amber-50">
                                          {t === timeSlots[0] && <span className="text-amber-600">🌴</span>}
                                        </td>
                                      )
                                    }
                                    if (appt) {
                                      const statusColor =
                                        appt.status === 'pending' ? 'bg-amber-400' :
                                        appt.status === 'completed' ? 'bg-gray-400' :
                                        appt.status === 'no_show' ? 'bg-red-300' : 'bg-sage-500'
                                      const patientName = `${appt.patientProfile?.first_name ?? ''} ${appt.patientProfile?.last_name ?? ''}`.trim()
                                      const animalNames = (appt.animals ?? []).map((an: any) => an.name).join(', ')
                                      return (
                                        <td key={m.id} className="py-0.5 px-0.5 align-top">
                                          <button onClick={() => setSelectedApptDetail(appt)}
                                            className={`${statusColor} text-white rounded-md px-1.5 py-0.5 truncate w-full text-left hover:opacity-90 transition-opacity cursor-pointer`}
                                            title={`${patientName}${animalNames ? ' · ' + animalNames : ''}${appt.reason ? ' · ' + appt.reason : ''}`}>
                                            {apptStartsHere ? (
                                              <span className="font-medium">{patientName || 'Patient'}{animalNames ? ` · ${animalNames}` : ''}</span>
                                            ) : '···'}
                                          </button>
                                        </td>
                                      )
                                    }
                                    return (
                                      <td key={m.id} className={`py-1 px-1 text-center ${inHours ? 'bg-white' : 'bg-gray-50'}`}>
                                        {inHours ? '' : <span className="text-gray-200">·</span>}
                                      </td>
                                    )
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )
                      })()}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ── MON CABINET ── */}
        {/* N'apparaît dans la barre que pour un praticien qui a un cabinet
            (voir Navbar/DoctorMobileTabBar) ; regroupe ici ce qui était
            avant dispersé entre RDV (infos/membres/secrétariat) et Profil
            (profil du cabinet) — retour d'Anaïs du 07/09/2026. */}
        {tab === 'cabinet' && clinic && (
          <div className="max-w-5xl space-y-5 animate-rise-in">
            <Link to="/dashboard/doctor?tab=home"
              className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-sage-600 transition-colors">
              ← Mon espace
            </Link>
            <ClinicHeader name={clinic.name} city={clinic.city} address={clinic.address} logoUrl={clinic.logo_url}
              offerActive={clinicStatus?.active} />

            {/* Cabinet non activé : ce que cela interdit, visible partout dans l'onglet. */}
            {clinicStatus && !clinicStatus.active && (
              <div className="rounded-2xl p-4 text-sm border bg-sage-50 border-sage-100 text-sage-800">
                <p className="font-medium">Cabinet non activé</p>
                <p className="mt-0.5">{clinicStatus.text}</p>
              </div>
            )}

            <SubTabs
              items={cabinetSections(isClinicAdmin).map(sct => ({
                ...sct,
                count: sct.id === 'equipe' ? clinicMembers.length : sct.id === 'secretariat' ? clinicStaff.length : undefined,
              }))}
              value={cabinetSection} onChange={id => setCabinetSectionRaw(id)} label="Sections du cabinet" />

            {cabinetSection === 'apercu' && (
              <ClinicOverview
                isAdmin={isClinicAdmin}
                memberCount={clinicMembers.length}
                maxMembers={clinicMaxMembers}
                seatsLeft={clinicSeats}
                inviteCode={clinic.invite_code}
                calendarHref="/dashboard/doctor?tab=disponibilites&view=shared"
                monthly={clinicMonthly}
                fillRate={clinicTable?.total.fillRate}
                activity={clinicTable?.rows}
                toReengage={isClinicAdmin ? patientsToReengage(clinicAppts as any, now).length : 0}
                unclosed={isClinicAdmin ? unclosedPastCount(clinicAppts as any, now) : 0}
                rating={isClinicAdmin ? reviewSummary(clinicReviews) : null}
                upcoming={isClinicAdmin ? upcomingAppointments(clinicAppts as any, clinicMembers as any, now) : []}
                months={isClinicAdmin ? monthlyBreakdown(clinicAppts as any, now, 6) : []}
                onGoTo={id => setCabinetSectionRaw(id === 'stats' ? 'stats' : 'equipe')}
              />
            )}

            {cabinetSection === 'equipe' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-semibold text-gray-900">Équipe ({clinicMembers.length})</h3>
                  {clinicStatus?.active && <p className="text-xs text-gray-500">{clinicStatus.text}</p>}
                </div>
                {removeMemberError && <p className="text-red-500 text-sm">{removeMemberError}</p>}
                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {clinicMembers.map((m: any) => {
                    const stats = clinicTable?.rows.find(r => r.doctorId === m.doctor_id)
                    return (
                      <div key={m.id} className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full bg-sage-100 flex items-center justify-center text-sage-700 font-bold text-sm flex-shrink-0 overflow-hidden">
                            {m.doctors?.profiles?.avatar_url
                              ? <img src={m.doctors.profiles.avatar_url} className="w-full h-full object-cover" alt="" loading="lazy" />
                              : (m.doctors?.profiles?.first_name?.[0]?.toUpperCase() ?? '?')}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-gray-800 truncate">
                              {m.doctors?.profiles?.first_name} {m.doctors?.profiles?.last_name}
                            </p>
                            <p className="text-xs text-gray-400 truncate">{m.doctors?.specialties?.join(' · ')}</p>
                          </div>
                    {clinic.owner_id === m.doctors?.user_id ? (
                      <span className="ml-auto text-xs bg-sage-100 text-sage-700 px-2 py-0.5 rounded-full">Admin</span>
                    ) : (
                      isClinicAdmin && (
                        confirmRemoveMemberId === m.id ? (
                          <span className="ml-auto flex flex-col items-end gap-0.5 text-xs">
                            <button
                              onClick={async () => {
                                setRemoveMemberError('')
                                try {
                                  await removeClinicMember.mutateAsync({ clinicMemberId: m.id, clinicId: clinic.id })
                                  setConfirmRemoveMemberId(null)
                                } catch (e: any) {
                                  setRemoveMemberError(e.message ?? 'Erreur lors du retrait du membre.')
                                }
                              }}
                              disabled={removeClinicMember.isPending}
                              className="text-red-500 hover:underline font-semibold">
                              Confirmer le retrait
                            </button>
                            <button onClick={() => setConfirmRemoveMemberId(null)} className="text-gray-400 hover:underline">
                              Annuler
                            </button>
                          </span>
                        ) : (
                          <button
                            onClick={() => { setRemoveMemberError(''); setConfirmRemoveMemberId(m.id) }}
                            className="ml-auto text-xs text-red-500 hover:underline">
                            Retirer
                          </button>
                        )
                      )
                    )}
                        </div>
                        {isClinicAdmin && stats && (
                          <p className="text-xs text-gray-500 mt-3 pt-3 border-t border-sand-100">
                            {stats.completedThisMonth} RDV ce mois
                            {' · '}{stats.rating === null ? 'pas d\'avis' : `${stats.rating.toString().replace('.', ',')} ★ (${stats.reviewCount})`}
                            {' · '}{m.doctors?.consultation_price ? `${m.doctors.consultation_price} €` : 'tarif non renseigné'}
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {cabinetSection === 'secretariat' && isClinicAdmin && (<div className="max-w-2xl space-y-5">
            {/* Secrétariat */}
            {isClinicAdmin && (
              <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
                <h3 className="font-semibold text-gray-900 mb-1">Secrétariat</h3>
                <p className="text-xs text-gray-400 mb-4">
                  Donnez un accès dédié à votre équipe administrative, sans partager vos identifiants.
                  L'email ci-dessous ne sert qu'à l'envoi : la connexion se fait avec un identifiant généré,
                  pas avec cette adresse.
                </p>

                {clinicStatus && !clinicStatus.active && (
                  <p className="text-sm text-sage-800 bg-sage-50 rounded-xl p-3 mb-4">
                    {canSellSubscriptions()
                      ? 'Le secrétariat est réservé aux cabinets abonnés : activez l’abonnement cabinet pour inviter un accès dédié.'
                      : 'Le secrétariat n’est pas disponible pour ce cabinet.'}
                  </p>
                )}
                <div className="flex gap-2 mb-4">
                  <input type="email" className="input text-sm flex-1" disabled={clinicStatus ? !clinicStatus.active : false}
                    placeholder="email@secretaire.fr"
                    value={secretaryEmail}
                    onChange={e => { setSecretaryEmail(e.target.value); setSecretaryInviteSuccess(false); setSecretaryPassword('') }} />
                  <button
                    onClick={async () => {
                      if (!secretaryEmail || !clinic?.id) return
                      setSecretaryInviteError('')
                      setSecretaryInviteSuccess(false)
                      try {
                        const result = await inviteSecretary.mutateAsync({ clinicId: clinic.id, email: secretaryEmail })
                        setSecretaryEmail('')
                        setSecretaryLoginIdentifier(result?.loginIdentifier ?? '')
                        setSecretaryPassword(result?.password ?? '')
                        setSecretaryInviteSuccess(true)
                      } catch (e: any) {
                        setSecretaryInviteError(e.message ?? "Erreur lors de l'envoi des identifiants.")
                      }
                    }}
                    disabled={inviteSecretary.isPending || (clinicStatus ? !clinicStatus.active : false)}
                    className="btn-primary text-sm px-4 py-2 whitespace-nowrap">
                    {inviteSecretary.isPending ? 'Envoi...' : 'Envoyer les identifiants'}
                  </button>
                </div>
                {secretaryInviteError && <p className="text-red-500 text-sm mb-3">{secretaryInviteError}</p>}
                {secretaryInviteSuccess && (
                  <div className="text-sage-600 text-sm mb-3">
                    <p>
                      {secretaryPassword ? "⚠️ Compte créé, mais l'email n'a pas pu être envoyé." : '✓ Identifiants envoyés par email.'}
                      {secretaryLoginIdentifier && <> Identifiant de connexion : <strong>{secretaryLoginIdentifier}</strong></>}
                    </p>
                    {secretaryPassword && (
                      <p className="mt-1">
                        Mot de passe à transmettre toi-même : <strong>{secretaryPassword}</strong>
                      </p>
                    )}
                  </div>
                )}

                {clinicStaff.length > 0 && (
                  <div className="space-y-3 pt-3 border-t border-gray-100">
                    {removeSecretaryError && <p className="text-red-500 text-sm">{removeSecretaryError}</p>}
                    {clinicStaff.map((s: any) => (
                      <div key={s.user_id} className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-sage-100 flex items-center justify-center text-sage-700 font-bold text-sm">
                          {s.first_name?.[0]?.toUpperCase() ?? '?'}
                        </div>
                        <div>
                          <p className="text-sm font-medium text-gray-800">
                            {s.first_name && s.last_name ? `${s.first_name} ${s.last_name}` : s.email}
                          </p>
                          <p className="text-xs text-gray-400">{s.email}</p>
                        </div>
                        {confirmRemoveSecretaryId === s.user_id ? (
                          <span className="ml-auto flex flex-col items-end gap-0.5 text-xs">
                            <button
                              onClick={async () => {
                                setRemoveSecretaryError('')
                                try {
                                  await removeSecretary.mutateAsync({ clinicId: clinic.id, userId: s.user_id })
                                  setConfirmRemoveSecretaryId(null)
                                  showToast('✓ Accès secrétariat retiré.')
                                } catch (e: any) {
                                  setRemoveSecretaryError(e.message ?? 'Erreur lors du retrait.')
                                }
                              }}
                              disabled={removeSecretary.isPending}
                              className="text-red-500 hover:underline font-semibold">
                              Confirmer le retrait
                            </button>
                            <button onClick={() => setConfirmRemoveSecretaryId(null)} className="text-gray-400 hover:underline">Annuler</button>
                          </span>
                        ) : (
                          <button
                            onClick={() => { setRemoveSecretaryError(''); setConfirmRemoveSecretaryId(s.user_id) }}
                            className="ml-auto text-xs text-red-500 hover:underline">
                            Retirer
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            </div>)}

            {cabinetSection === 'stats' && (<>
            {/* Statistiques — déplacées ici depuis l'onglet Statistiques
                (masqué de la barre quand il y a un cabinet, retour d'Anaïs
                du 07/09/2026). Le créateur voit le détail de chaque
                praticien du cabinet ; un simple membre ne voit que les
                siennes, comme avant. */}
            <div>
              <h3 className="font-semibold text-gray-900 mb-1">
                {isClinicAdmin ? 'Statistiques du cabinet' : 'Mes statistiques'}
              </h3>
              <p className="text-xs text-gray-400 mb-4">
                {isClinicAdmin
                  ? "Visible uniquement par vous, en tant que créateur du cabinet — les autres membres ne voient que leurs propres statistiques."
                  : 'Un aperçu de votre propre activité sur la plateforme.'}
              </p>

              {isClinicAdmin ? (
                <ClinicStatsPanel
                  members={clinicMembers as any}
                  appointments={clinicAppts as any}
                  availabilities={clinicAvailabilities as any}
                  reviews={clinicReviews}
                  now={now}
                />
              ) : (
                <>
                  {hasUnclosedPastAppts && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm px-4 py-3 rounded-xl mb-4">
                      💡 Vos statistiques resteront vides tant que vos rendez-vous passés ne sont pas clôturés
                      (bouton Terminé/Absent(e) sur chaque RDV).
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
                    <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 text-center">
                      <p className="text-2xl font-bold text-sage-600"><AnimatedCounter target={totalRevenue} suffix=" €" /></p>
                      <p className="text-xs text-gray-500 mt-1">Revenu total</p>
                    </div>
                    <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 text-center">
                      <p className="text-2xl font-bold text-sage-600"><AnimatedCounter target={revenueLast30Days} suffix=" €" /></p>
                      <p className="text-xs text-gray-500 mt-1">Revenu (30j)</p>
                    </div>
                    <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 text-center">
                      <p className={`text-2xl font-bold ${noShowRate !== null && noShowRate > 15 ? 'text-red-500' : 'text-sage-600'}`}>
                        {noShowRate !== null ? `${noShowRate}%` : '—'}
                      </p>
                      <p className="text-xs text-gray-500 mt-1">No-show</p>
                    </div>
                    <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 text-center">
                      <p className="text-2xl font-bold text-sage-600">{cancellationRate !== null ? `${cancellationRate}%` : '—'}</p>
                      <p className="text-xs text-gray-500 mt-1">Annulation</p>
                    </div>
                  </div>
                  <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="font-semibold text-sm text-gray-900">Taux de remplissage (30 derniers jours)</h4>
                      <span className="text-lg font-bold text-sage-600">{fillRate !== null ? `${fillRate}%` : '—'}</span>
                    </div>
                    {fillRate !== null ? (
                      <AnimatedBar percent={fillRate} />
                    ) : (
                      <p className="text-xs text-gray-400">Renseignez vos disponibilités pour voir cette statistique.</p>
                    )}
                  </div>
                </>
              )}
            </div>

            </>)}

            {cabinetSection === 'reglages' && isClinicAdmin && (<div className="max-w-2xl space-y-5">
              {/* Profil du cabinet : nom, adresse, téléphone, logo — réservé au créateur. */}
              <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
                <div className="flex items-center justify-between mb-5">
                  <div>
                    <h3 className="text-lg font-bold text-gray-900">Profil du cabinet</h3>
                    <p className="text-sm text-gray-500 mt-0.5">Visible par les patients sur la fiche du cabinet</p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-xs text-gray-400 mb-1">Code d'invitation</p>
                    <span className="font-mono font-bold text-sage-600 bg-sage-50 px-3 py-1 rounded-lg text-sm tracking-widest">
                      {clinic.invite_code}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-4 mb-5">
                  <div className="relative w-16 h-16 flex-shrink-0 group">
                    <div className="w-16 h-16 rounded-2xl bg-sage-100 flex items-center justify-center text-2xl overflow-hidden">
                      {clinic.logo_url
                        ? <img src={clinic.logo_url} className="w-full h-full object-cover" alt={clinic.name} loading="lazy" />
                        : '🏥'}
                    </div>
                    <label className="absolute inset-0 rounded-2xl bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer">
                      <span className="text-white text-xs font-medium">{clinicLogoUploading ? '...' : '📷'}</span>
                      <input type="file" accept="image/*" className="hidden"
                        onChange={e => { const f = e.target.files?.[0]; if (f) handleClinicLogoUpload(f); e.target.value = '' }} />
                    </label>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-gray-700">Logo du cabinet</p>
                    <p className="text-xs text-gray-400">Survolez la photo pour la changer</p>
                    {clinicLogoError && <p className="text-red-500 text-xs mt-1">{clinicLogoError}</p>}
                  </div>
                </div>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="clinic-name" className="block text-sm font-medium text-gray-700 mb-1">Nom du cabinet</label>
                    <input className="input" defaultValue={clinic.name} id="clinic-name" />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Ville</label>
                      <input className="input" defaultValue={clinic.city ?? ''} id="clinic-city" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Adresse</label>
                      <input className="input" defaultValue={clinic.address ?? ''} id="clinic-address" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Téléphone du cabinet</label>
                    <input className="input" defaultValue={clinic.phone ?? ''} id="clinic-phone" />
                  </div>
                  {clinicInfoError && <p className="text-red-500 text-sm">{clinicInfoError}</p>}
                  <button onClick={async () => {
                    setClinicInfoError('')
                    const name    = (document.getElementById('clinic-name') as HTMLInputElement).value
                    const city    = (document.getElementById('clinic-city') as HTMLInputElement).value
                    const address = (document.getElementById('clinic-address') as HTMLInputElement).value
                    const phone   = (document.getElementById('clinic-phone') as HTMLInputElement).value
                    try {
                      await updateClinic.mutateAsync({ id: clinic.id, name, city, address, phone })
                      showToast('✓ Cabinet mis à jour avec succès !')
                    } catch (e: any) {
                      setClinicInfoError(e?.message ?? "Erreur lors de l'enregistrement, réessaie.")
                    }
                  }} disabled={updateClinic.isPending} className="btn-primary w-full">
                    {updateClinic.isPending ? 'Enregistrement...' : 'Enregistrer les modifications du cabinet'}
                  </button>
                </div>
              </div>

            {/* Zone dangereuse — réservée au créateur. Fermer le cabinet ne
                supprime aucune donnée patient/RDV (seuls doctor_id/patient_id
                y sont rattachés, pas clinic_id) : seules l'identité du
                cabinet, ses tarifs communs (clinic_services) et l'accès de
                son éventuel secrétariat (clinic_staff) disparaissent — tout
                en CASCADE depuis `clinics`. */}
            {isClinicAdmin && (
              <div className="bg-white rounded-2xl p-5 shadow-sm border border-red-100">
                <h3 className="font-semibold text-red-600 mb-1">Zone dangereuse</h3>
                <p className="text-xs text-gray-500 mb-4">
                  Fermez ce cabinet si vous changez d'activité (reprise en solo ou en tant que salarié).
                  Vos rendez-vous et vos patients restent intacts : seuls le cabinet, ses tarifs communs et
                  les comptes secrétariat de ce cabinet (supprimés, leurs titulaires ne pourront plus se connecter) disparaissent.
                  {clinicMembers.length > 1 && ' Retirez d\'abord vos confrères ci-dessus : un cabinet avec d\'autres membres ne peut pas être supprimé.'}
                </p>
                {deleteClinicError && <p className="text-red-500 text-sm mb-3">{deleteClinicError}</p>}
                {confirmDeleteClinic ? (
                  <div className="flex items-center gap-3 text-sm">
                    <span className="text-red-600">Vraiment fermer « {clinic.name} » ?</span>
                    <button
                      onClick={async () => {
                        setDeleteClinicError('')
                        try {
                          await deleteClinic.mutateAsync({ clinicId: clinic.id, doctorId: doctor!.id })
                          showToast('✓ Cabinet fermé.')
                          setConfirmDeleteClinic(false)
                          // L'onglet Cabinet n'existe plus : retour sur Statistiques
                          // (qui reprend sa place dans la barre sans cabinet).
                          navigate('/dashboard/doctor?tab=stats')
                        } catch (e: any) {
                          setDeleteClinicError(e.message ?? 'Erreur lors de la fermeture du cabinet.')
                        }
                      }}
                      disabled={deleteClinic.isPending}
                      className="text-red-500 hover:underline font-semibold">
                      {deleteClinic.isPending ? 'Fermeture...' : 'Oui, fermer le cabinet'}
                    </button>
                    <button onClick={() => setConfirmDeleteClinic(false)} className="text-gray-400 hover:underline">
                      Annuler
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => { setDeleteClinicError(''); setConfirmDeleteClinic(true) }}
                    disabled={clinicMembers.length > 1}
                    className="btn-danger text-sm px-4 py-2 disabled:opacity-40 disabled:cursor-not-allowed">
                    Fermer le cabinet
                  </button>
                )}
              </div>
            )}
            </div>)}
          </div>
        )}

        {/* ── MON PROFIL ── */}
        {tab === 'profil' && (
          <div className="max-w-5xl space-y-6 animate-rise-in">
            <Link to="/dashboard/doctor?tab=home"
              className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-sage-600 transition-colors">
              ← Mon espace
            </Link>

            <ProfileSummary
              name={`${profile?.first_name ?? ''} ${profile?.last_name ?? ''}`.trim()}
              avatarUrl={profile?.avatar_url}
              specialties={doctor?.specialties ?? []}
              verification={doctor?.verification_status as 'verified' | 'pending' | 'rejected' | undefined}
              planLabel={profilePlanLabel}
              listed={doctor?.is_listed}
              completeness={completeness}
            />
            <SubTabs items={PROFILE_SECTIONS} value={profileSection} onChange={setProfileSection} label="Sections du profil" />

            {profileSection === 'profil' && (<>
            {/* Espace secrétariat : compte à part entière avec ses propres
                identifiants — ce lien renvoie vers la page de connexion,
                pas vers un dashboard partagé avec cette session (voir
                invite-clinic-secretary). */}
            {clinic && (
              <Link to="/login"
                className="max-w-2xl flex items-center gap-3 bg-white rounded-2xl p-4 shadow-sm border border-gray-100 text-sm text-gray-600 hover:bg-gray-50 transition-colors">
                <span className="text-xl">🏥</span>
                <span>
                  <span className="block font-medium text-gray-800">Espace secrétariat</span>
                  <span className="block text-xs text-gray-400">Se connecter avec les identifiants dédiés du cabinet</span>
                </span>
              </Link>
            )}

            {/* Pas de cabinet : accès direct à la création/adhésion, sinon
                enfoui dans RDV > Agenda partagé (demande d'Anaïs, 05/10/2026). */}
            {!clinic && !clinicLoading && (
              <Link to="/dashboard/doctor?tab=disponibilites&view=shared"
                className="max-w-2xl flex items-center gap-3 bg-white rounded-2xl p-4 shadow-sm border border-gray-100 text-sm text-gray-600 hover:bg-gray-50 transition-colors">
                <span className="text-xl">🏥</span>
                <span>
                  <span className="block font-medium text-gray-800">Créer ou rejoindre un cabinet</span>
                  <span className="block text-xs text-gray-400">Partagez agenda, tarifs et patientèle avec vos confrères</span>
                </span>
              </Link>
            )}

            {/* Profil personnel — en cartes (identité, présentation, coordonnées, ce que voient les patients),
                sur deux colonnes à partir de la taille tablette ; UN SEUL bouton Enregistrer, tout en bas : il
                enregistre tout le formulaire, interrupteurs compris. */}
            <div className="md:columns-2 md:gap-5 [&>*]:mb-5 [&>*]:break-inside-avoid">
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
              <div className="mb-5">
                <h2 className="text-lg font-bold text-gray-900">Identité</h2>
                <p className="text-sm text-gray-500 mt-0.5">
                  {clinic ? 'Visible dans l\'agenda partagé du cabinet' : 'Ces informations sont visibles par les patients'}
                </p>
              </div>
              <div className="flex items-center gap-4 mb-5">
                <div className="relative w-16 h-16 flex-shrink-0 group">
                  <div className="w-16 h-16 rounded-full bg-sage-100 flex items-center justify-center text-2xl overflow-hidden">
                    {profile?.avatar_url
                      ? <img src={profile.avatar_url} className="w-full h-full object-cover" alt="Photo de profil" loading="lazy" />
                      : '👤'}
                  </div>
                  <label className="absolute inset-0 rounded-full bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer">
                    <span className="text-white text-xs font-medium">{photoUploading ? '...' : '📷'}</span>
                    <input type="file" accept="image/*" className="hidden"
                      onChange={e => { const f = e.target.files?.[0]; if (f) handlePhotoUpload(f); e.target.value = '' }} />
                  </label>
                </div>
                <div>
                  <p className="text-sm font-medium text-gray-700">Ma photo</p>
                  <p className="text-xs text-gray-400">Survolez la photo pour la changer</p>
                  {photoError && <p className="text-red-500 text-xs mt-1">{photoError}</p>}
                </div>
              </div>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="profile-first-name" className="block text-sm font-medium text-gray-700 mb-1">Prénom</label>
                    <input id="profile-first-name" className="input" value={profileForm.first_name}
                      onChange={e => setProfileForm(f => ({ ...f, first_name: e.target.value }))} />
                  </div>
                  <div>
                    <label htmlFor="profile-last-name" className="block text-sm font-medium text-gray-700 mb-1">Nom</label>
                    <input id="profile-last-name" className="input" value={profileForm.last_name}
                      onChange={e => setProfileForm(f => ({ ...f, last_name: e.target.value }))} />
                  </div>
                </div>
                <PractitionerTypePicker
                  selectedIds={profileForm.specialties}
                  onChange={ids => setProfileForm(f => ({ ...f, specialties: ids }))}
                  otherText={otherProfession}
                  onOtherTextChange={setOtherProfession}
                />
              </div>
            </div>

            {/* La bio reste éditable même pour un membre de cabinet — seules ville/adresse
                dépendent du cabinet, pas la présentation personnelle du praticien. */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
              <h2 className="font-semibold text-gray-900 mb-3">Présentation</h2>
              <RichTextEditor value={profileForm.bio}
                onChange={bio => setProfileForm(f => ({ ...f, bio }))}
                placeholder="Décrivez votre activité, votre expérience..." />
            </div>

            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
              <h2 className="font-semibold text-gray-900 mb-3">Coordonnées</h2>
              <div className="space-y-4">
                <div>
                  <label htmlFor="profile-phone" className="block text-sm font-medium text-gray-700 mb-1">Téléphone</label>
                  <input id="profile-phone" className="input" value={profileForm.phone}
                    onChange={e => setProfileForm(f => ({ ...f, phone: e.target.value }))} />
                </div>
                {!clinic && (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="profile-city" className="block text-sm font-medium text-gray-700 mb-1">Ville</label>
                      <input id="profile-city" className="input" value={profileForm.city}
                        onChange={e => setProfileForm(f => ({ ...f, city: e.target.value }))} />
                    </div>
                    <div>
                      <label htmlFor="profile-address" className="block text-sm font-medium text-gray-700 mb-1">Adresse</label>
                      <input id="profile-address" className="input" value={profileForm.address}
                        onChange={e => setProfileForm(f => ({ ...f, address: e.target.value }))} />
                    </div>
                  </div>
                )}
                <div>
                  <label htmlFor="profile-home-address" className="block text-sm font-medium text-gray-700 mb-1">Adresse postale</label>
                  <input id="profile-home-address" className="input" value={profileForm.home_address}
                    onChange={e => setProfileForm(f => ({ ...f, home_address: e.target.value }))}
                    placeholder="12 rue des Lilas, 75001 Paris" />
                </div>
              </div>
            </div>

            {/* Espèces acceptées, déplacement à domicile, messagerie et visibilité : propres au
                praticien lui-même, indépendants du cabinet (contrairement à ville/adresse). */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
              <h2 className="font-semibold text-gray-900 mb-4">Ce que voient les patients</h2>
              <Toggle checked={profileForm.is_listed} label="🔎 Apparaître dans la recherche"
                onChange={v => setProfileForm(f => ({ ...f, is_listed: v }))}
                description={profileForm.is_listed
                  ? 'Votre fiche est visible par les propriétaires dans les résultats de recherche.'
                  : 'Votre fiche n\u2019apparaît plus dans les résultats et ne peut plus être ouverte par un lien. Les patients qui ont déjà un rendez-vous avec vous continuent de vous voir, et vous gardez l\u2019accès complet à votre espace.'} />
              <Toggle checked={profileForm.messaging_enabled} label="💬 Recevoir des messages des patients"
                onChange={v => setProfileForm(f => ({ ...f, messaging_enabled: v }))}
                description={
                  <>
                    <span className="block">Facultatif : désactivez-la si vous préférez le téléphone.</span>
                    {!profileForm.messaging_enabled && (
                      <span className="block mt-1">
                        Les patients ne pourront plus vous envoyer de nouveaux messages. Vos conversations déjà en cours restent visibles.
                      </span>
                    )}
                  </>
                } />
              <Toggle checked={profileForm.home_visit} label="🏠 Je me déplace à domicile"
                onChange={v => setProfileForm(f => ({ ...f, home_visit: v }))}
                description="Affiché sur votre fiche : les patients savent que vous vous déplacez." />
              <div className="pt-4 mt-1 border-t border-sand-100">
                <label className="block text-sm font-medium text-gray-900 mb-2">Espèces acceptées</label>
                <div className="flex flex-wrap gap-2">
                  {PRACTICE_SPECIES_OPTIONS.map(opt => (
                    <button type="button" key={opt.id} onClick={() => toggleProfileSpecies(opt.id)}
                      aria-pressed={profileForm.accepted_species.includes(opt.id)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                        profileForm.accepted_species.includes(opt.id)
                          ? 'bg-sage-500 border-sage-500 text-white'
                          : 'bg-white border-gray-200 text-gray-600 hover:border-sage-300'
                      }`}>
                      {opt.icon} {opt.id}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            </div>

            {/* UN SEUL enregistrement, tout en bas : couvre l'identité, la présentation, les
                coordonnées et ce que voient les patients. */}
            <div className="max-w-md mx-auto">
              {profileError && <p className="text-red-500 text-sm mb-2">{profileError}</p>}
              {profileSaved && <p className="text-sage-600 text-sm mb-2">✓ Informations enregistrées.</p>}
              <button onClick={submitProfile} disabled={updateProfile.isPending || updateDoctorInfo.isPending} className="btn-primary w-full">
                {(updateProfile.isPending || updateDoctorInfo.isPending) ? 'Enregistrement...' : 'Enregistrer mes informations'}
              </button>
              <p className="text-xs text-gray-400 text-center mt-2">Enregistre tous les changements de cette page.</p>
            </div>
            </>)}

            {profileSection === 'abonnement' && (<div className="max-w-2xl space-y-6">
            {/* ABONNEMENT — offre, paiement et résiliation (voir /abonnement) */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-gray-900">Mon abonnement</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {quota && !quota.paid
                      ? (quota.used >= quota.quota
                        ? `Vos ${quota.quota} rendez-vous offerts sont utilisés : les nouvelles réservations sont suspendues.`
                        : `Offre gratuite : ${quota.used} rendez-vous sur ${quota.quota} offerts utilisés.`)
                      : canSellSubscriptions()
                        ? "Consultez votre offre, vos factures et gérez votre abonnement."
                        : "Votre abonnement est actif."}
                  </p>
                </div>
                {canSellSubscriptions() && (
                  <Link to="/abonnement" className="btn-secondary text-sm">
                    {hasPro === false ? 'Voir les offres' : 'Gérer mon abonnement'}
                  </Link>
                )}
              </div>
              <CardOnFileBox variant="default" quota={quota} className="mt-4" />
            </div>

            {/* VÉRIFICATION DU PROFIL — dépôt des documents justificatifs */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
              <div className="flex items-center justify-between mb-1">
                <h2 className="font-semibold text-gray-900">Vérification de mon profil</h2>
                {doctor?.verification_status === 'verified' && (
                  <span className="badge bg-sage-100 text-sage-700">✓ Vérifié</span>
                )}
                {doctor?.verification_status === 'pending' && (
                  <span className="badge bg-amber-100 text-amber-700">En attente</span>
                )}
                {doctor?.verification_status === 'rejected' && (
                  <span className="badge bg-red-100 text-red-700">Rejeté</span>
                )}
              </div>
              <p className="text-xs text-gray-500 mb-4">
                Déposez vos documents justificatifs, autant que nécessaire, un par envoi (diplôme, attestation de
                certification, carte professionnelle, extrait Kbis du cabinet...) pour que votre profil soit vérifié
                et visible dans les résultats de recherche.
              </p>

              <div className="flex flex-wrap items-center gap-2 mb-1">
                <select className="input text-sm w-auto" value={verificationDocType}
                  onChange={e => setVerificationDocType(e.target.value)}>
                  {VERIFICATION_DOC_TYPES.map(t => <option key={t}>{t}</option>)}
                </select>
                <input type="text" className="input text-sm w-auto" placeholder="Nom du document (optionnel)"
                  value={verificationDocLabel} onChange={e => setVerificationDocLabel(e.target.value)} />
                <label className="btn-secondary text-sm cursor-pointer">
                  Choisir un fichier
                  <input type="file" accept="image/*,.pdf" className="hidden" disabled={verificationUploading}
                    onChange={e => { const f = e.target.files?.[0]; if (f) { setVerificationPendingFile(f); setVerificationSent(false) } e.target.value = '' }} />
                </label>
              </div>
              {verificationPendingFile && (
                <div className="flex items-center gap-2 mb-4 text-sm bg-sage-50 rounded-xl px-3 py-2">
                  <span className="flex-1 truncate min-w-0">📎 {verificationPendingFile.name}</span>
                  <button type="button" onClick={() => setVerificationPendingFile(null)}
                    className="text-gray-400 hover:text-red-500 transition-colors" title="Annuler">✕</button>
                  <button type="button" onClick={handleUploadVerificationDocument} disabled={verificationUploading}
                    className="btn-primary text-xs px-3 py-1.5">
                    {verificationUploading ? 'Envoi...' : 'Envoyer'}
                  </button>
                </div>
              )}
              {!verificationPendingFile && <div className="mb-4" />}
              {verificationError && <p className="text-red-500 text-xs mb-3">{verificationError}</p>}
                {verificationSent && <p className="text-sage-700 text-xs mb-3">✓ Document envoyé. Vous pouvez en ajouter d&apos;autres : un document par envoi.</p>}

              {verificationDocuments.length === 0 ? (
                <p className="text-xs text-gray-400">Aucun document déposé pour l&apos;instant.</p>
              ) : (
                <ul className="space-y-2">
                  {verificationDocuments.map((doc: any) => (
                    <li key={doc.id} className="flex items-center justify-between text-sm bg-gray-50 rounded-xl px-3 py-2">
                      <a href={doc.file_url} target="_blank" rel="noreferrer" className="text-sage-600 hover:underline">
                        📄 {doc.document_type}{doc.document_label ? ` — ${doc.document_label}` : ''} ({doc.file_name})
                      </a>
                      <button onClick={() => deleteVerificationDocument.mutate({ id: doc.id, doctorId: doctor!.id })}
                        className="text-gray-300 hover:text-red-500 transition-colors" title="Supprimer">
                        ✕
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            </div>)}

            {profileSection === 'notifications' && (<div className="max-w-2xl space-y-6">
            {/* NOTIFICATIONS PUSH */}
            {pushStatus?.supported && (
              <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
                <h2 className="font-semibold text-gray-900 mb-1">🔔 Notifications</h2>
                <p className="text-xs text-gray-500 mb-4">
                  Recevez une notification sur cet appareil même quand Banimak n'est pas ouvert
                  (nouveau message, RDV, avis...).
                </p>
                {pushError && <p className="text-red-500 text-xs mb-3">{pushError}</p>}
                <button onClick={handleTogglePush} disabled={enablePush.isPending || disablePush.isPending}
                  className={pushStatus.subscribed ? 'btn-secondary text-sm' : 'btn-primary text-sm'}>
                  {enablePush.isPending || disablePush.isPending
                    ? '...'
                    : pushStatus.subscribed ? 'Désactiver les notifications' : 'Activer les notifications'}
                </button>
              </div>
            )}

            {/* FLUX CALENDRIER ABONNABLE — synchronise tout l'agenda confirmé
                dans Google/Apple Calendar au lieu d'exporter chaque RDV un
                par un. */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
              <h2 className="font-semibold text-gray-900 mb-1">📅 Synchroniser mon agenda</h2>
              <p className="text-xs text-gray-500 mb-4">
                Colle ce lien dans Google Calendar ("Autres agendas" → "À partir de l'URL") ou
                Apple Calendar ("Fichier" → "Nouvel abonnement") pour voir tous tes RDV confirmés
                se mettre à jour automatiquement, sans export manuel.
              </p>
              {calendarFeedError && (
                <p className="text-red-500 text-xs mb-3">Impossible de charger ton lien de calendrier. Réessaie plus tard.</p>
              )}
              {calendarFeedUrl && (
                <div className="flex items-center gap-2 mb-3">
                  <input readOnly value={calendarFeedUrl} onFocus={e => e.target.select()}
                    className="input text-xs flex-1 font-mono" />
                  <button onClick={handleCopyFeedUrl} className="btn-secondary text-xs px-3 py-2 whitespace-nowrap">
                    {feedCopied ? '✓ Copié' : 'Copier'}
                  </button>
                </div>
              )}
              {regenerateFeedError && <p className="text-red-500 text-xs mb-2">{regenerateFeedError}</p>}
              {!confirmRegenerateFeed ? (
                <button onClick={() => setConfirmRegenerateFeed(true)}
                  className="text-xs text-gray-400 hover:text-red-500 hover:underline transition-colors">
                  Régénérer le lien
                </button>
              ) : (
                <div className="text-xs">
                  <p className="text-gray-600 mb-1">L'ancien lien cessera de fonctionner (à refaire dans ton calendrier). Continuer ?</p>
                  <div className="flex gap-3">
                    <button
                      onClick={() => {
                        setRegenerateFeedError('')
                        regenerateFeedToken.mutate(undefined, {
                          onError: (e: any) => setRegenerateFeedError(e?.message ?? 'Erreur lors de la régénération, réessaie.'),
                        })
                        setConfirmRegenerateFeed(false)
                      }}
                      disabled={regenerateFeedToken.isPending}
                      className="text-red-500 hover:underline font-semibold">
                      Régénérer
                    </button>
                    <button onClick={() => setConfirmRegenerateFeed(false)} className="text-gray-400 hover:underline">
                      Annuler
                    </button>
                  </div>
                </div>
              )}
            </div>

            </div>)}

            {profileSection === 'donnees' && (<div className="max-w-2xl space-y-6">
            {/* EXPORT DES DONNÉES — droit à la portabilité (RGPD art. 20) */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
              <h2 className="font-semibold text-gray-900 mb-1">Mes données</h2>
              <p className="text-xs text-gray-500 mb-4">
                Téléchargez une copie de toutes vos données personnelles (profil, patients, rendez-vous, messages,
                avis…) dans un fichier structuré.
              </p>
              {exportError && <p className="text-red-500 text-xs mb-3">{exportError}</p>}
              <button onClick={handleExportData} disabled={exportMyData.isPending}
                className="btn-secondary text-sm">
                {exportMyData.isPending ? 'Préparation...' : '⬇️ Télécharger mes données'}
              </button>
            </div>

            {/* ZONE DE DANGER */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-red-100">
              <h2 className="font-semibold text-red-600 mb-1">Zone de danger</h2>
              <p className="text-xs text-gray-500 mb-4">
                La suppression de votre compte est définitive : profil, rendez-vous, disponibilités,
                messages, avis{clinic ? (isClinicAdmin ? ', votre cabinet (les autres membres perdront l\'accès à l\'agenda partagé)' : ', votre adhésion au cabinet') : ''} — tout sera effacé sans possibilité de retour en arrière.
              </p>
              {hasSubscriptionToEnd(mySubscriptions) && (
                <p className="text-sm text-amber-800 bg-amber-50 rounded-xl p-3 mb-4">
                  Vous avez un abonnement en cours : il sera arrêté en même temps que votre compte, sans nouveau prélèvement.
                  La période déjà réglée n&apos;est pas remboursée.
                </p>
              )}
              {deleteAccountError && <p className="text-red-500 text-sm mb-3">{deleteAccountError}</p>}
              {!confirmDeleteAccount ? (
                <button onClick={() => setConfirmDeleteAccount(true)}
                  className="text-sm text-red-500 hover:underline font-medium">
                  Supprimer mon compte
                </button>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-gray-700 font-medium">Es-tu sûr(e) ? Cette action est irréversible.</p>
                  {/* Même friction volontaire que côté patient (ProfilPage) :
                      un compte praticien peut posséder un cabinet et
                      l'historique de plusieurs patients — deux clics sans
                      confirmation tapée n'étaient pas cohérents avec la
                      gravité de l'action. */}
                  <label className="text-xs text-gray-500 block">
                    Tapez <strong>SUPPRIMER</strong> pour confirmer
                  </label>
                  <input className="input text-sm max-w-xs" value={deleteConfirmText}
                    onChange={e => setDeleteConfirmText(e.target.value)}
                    placeholder="SUPPRIMER" autoFocus />
                  <div className="flex gap-2">
                    <button onClick={handleDeleteAccount}
                      disabled={deleteConfirmText !== 'SUPPRIMER' || deleteAccount.isPending}
                      className="btn-primary bg-red-500 hover:bg-red-600 text-sm px-4 py-2">
                      {deleteAccount.isPending ? 'Suppression...' : 'Oui, supprimer définitivement'}
                    </button>
                    <button onClick={() => { setConfirmDeleteAccount(false); setDeleteConfirmText('') }} className="btn-secondary text-sm px-4 py-2">
                      Annuler
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* md:hidden : sur desktop la Navbar affiche déjà son propre
                bouton pour ce rôle (elle ne le masque que sur mobile, voir
                son commentaire) — sans ce filtre, les deux étaient visibles
                en même temps sur grand écran. */}
            <button onClick={() => signOut().then(() => navigate('/'))}
              className="md:hidden w-full flex items-center justify-center gap-2 bg-white border border-gray-200 rounded-2xl shadow-sm text-sm text-red-500 font-medium py-3.5">
              🚪 Déconnexion
            </button>
            </div>)}
          </div>
        )}

        {/* ── MESSAGES ── */}
        {tab === 'messages' && !isTabLocked('messages', hasPro) && (
          <div className="animate-rise-in">
            <Link to="/dashboard/doctor?tab=home"
              className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-sage-600 transition-colors mb-4">
              ← Mon espace
            </Link>
            <div className="flex gap-4" style={{ height: 'calc(100vh - 12rem)' }}>
            {/* Contacts */}
            <aside className="w-64 flex-shrink-0 bg-white rounded-2xl border border-gray-100 shadow-sm flex flex-col overflow-hidden">
              <div className="p-4 border-b border-gray-100 flex items-center justify-between">
                <p className="text-sm font-semibold text-gray-900">Conversations</p>
                <button onClick={() => { setShowNewMsg(true); setSearchQuery('') }}
                  className="text-xs bg-sage-500 text-white px-3 py-1.5 rounded-lg hover:bg-sage-600 transition-colors">
                  + Nouveau
                </button>
              </div>

              {/* Recherche nouveau message — limitée aux patients avec RDV */}
              {showNewMsg && (
                <div className="p-3 border-b border-gray-100 bg-sage-50">
                  <p className="text-xs font-medium text-gray-600 mb-2">Nouveau message</p>
                  <input
                    className="input text-sm w-full"
                    placeholder="Rechercher parmi vos patients..."
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    autoFocus
                  />
                  {newMsgResults.length > 0 && (
                    <div className="mt-2 space-y-1 max-h-56 overflow-y-auto">
                      {newMsgResults.map(r => (
                        <button key={r.user_id}
                          onClick={() => {
                            setSelectedUserId(r.user_id)
                            unhideConversation(r.user_id)
                            setShowNewMsg(false)
                            setSearchQuery('')
                          }}
                          className="w-full text-left flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-white transition-colors text-sm">
                          <div className="w-7 h-7 rounded-full bg-sage-100 flex items-center justify-center text-xs text-sage-700 font-bold flex-shrink-0">
                            {r.name[0]}
                          </div>
                          <span className="text-gray-700">{r.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {newMsgResults.length === 0 && (
                    <p className="text-xs text-gray-400 mt-2 text-center">
                      {contacts.length === 0
                        ? "Aucun patient n'a encore eu de rendez-vous avec vous."
                        : 'Aucun résultat.'}
                    </p>
                  )}
                  <button onClick={() => setShowNewMsg(false)}
                    className="text-xs text-gray-400 hover:text-gray-600 mt-2 w-full text-center">
                    Annuler
                  </button>
                </div>
              )}

              <div className="p-3 border-b border-gray-100">
                <input
                  type="text"
                  value={messageSearch}
                  onChange={e => setMessageSearch(e.target.value)}
                  placeholder="Chercher par nom (patient ou animal)..."
                  className="input text-xs py-1.5"
                />
              </div>

              <div className="flex-1 overflow-y-auto">
                {sortedContacts.length === 0 ? (
                  <p className="text-xs text-gray-400 p-4 text-center">Aucune conversation pour l'instant.</p>
                ) : filteredMessageContacts.length === 0 ? (
                  <p className="text-xs text-gray-400 p-4 text-center">Aucun résultat.</p>
                ) : filteredMessageContacts.map((c: any) => (
                  <div key={c.user_id} onClick={() => setSelectedUserId(c.user_id)}
                    className={`group w-full text-left p-3 flex items-center gap-3 hover:bg-gray-50 transition-colors cursor-pointer
                      ${selectedUserId === c.user_id ? 'bg-sage-50' : ''}`}>
                    <div className="w-8 h-8 rounded-full bg-sage-100 flex items-center justify-center text-xs text-sage-700 font-bold flex-shrink-0">
                      {c.name[0]}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm truncate ${c.unread > 0 ? 'font-bold text-gray-900' : 'font-medium text-gray-700'}`}>{c.name}</p>
                      {c.lastContent && (
                        <p className={`text-xs truncate ${c.unread > 0 ? 'text-gray-600' : 'text-gray-400'}`}>{c.lastContent}</p>
                      )}
                    </div>
                    {c.unread > 0 && (
                      <span className="flex-shrink-0 w-5 h-5 bg-sage-500 text-white text-xs rounded-full flex items-center justify-center font-medium">
                        {c.unread > 9 ? '9+' : c.unread}
                      </span>
                    )}
                    {confirmDeleteConvId === c.user_id ? (
                      <span className="flex-shrink-0 flex flex-col items-end gap-0.5 text-xs">
                        <button onClick={e => { e.stopPropagation(); handleDeleteConversation(c.user_id) }}
                          className="text-red-500 hover:underline font-semibold">Supprimer</button>
                        <button onClick={e => { e.stopPropagation(); setConfirmDeleteConvId(null) }}
                          className="text-gray-400 hover:underline">Annuler</button>
                      </span>
                    ) : (
                      <button onClick={e => { e.stopPropagation(); setConfirmDeleteConvId(c.user_id) }}
                        className="flex-shrink-0 text-xs text-gray-400 hover:text-red-500 hover:underline transition-colors"
                        title="Supprimer la conversation">
                        Suppr.
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </aside>

            {/* Zone chat */}
            <div className="flex-1 bg-white rounded-2xl border border-gray-100 shadow-sm flex flex-col overflow-hidden">
              {!selectedUserId ? (
                <div className="flex-1 flex items-center justify-center text-gray-400 text-sm">
                  Sélectionnez une conversation
                </div>
              ) : (
                <>
                  <div className="p-4 border-b border-gray-100 flex-shrink-0">
                    <p className="font-semibold text-sm text-gray-900">
                      {sortedContacts.find((c: any) => c.user_id === selectedUserId)?.name}
                    </p>
                  </div>
                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    {messages.map((m: any) => {
                      const mine = m.sender_id === user?.id
                      return (
                        <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                          <div className={`max-w-xs px-4 py-2.5 rounded-2xl text-sm
                            ${mine ? 'bg-sage-500 text-white rounded-br-sm' : 'bg-gray-100 text-gray-800 rounded-bl-sm'}`}>
                            <p>{m.content}</p>
                            <p className={`text-xs mt-1 ${mine ? 'text-sage-200' : 'text-gray-400'}`}>
                              {formatInTimeZone(new Date(m.created_at), PARIS_TZ, 'HH:mm', { locale: fr })}
                            </p>
                          </div>
                        </div>
                      )
                    })}
                    <div ref={bottomRef} />
                  </div>
                  <form onSubmit={async e => {
                    e.preventDefault()
                    if (!msgText.trim() || !selectedUserId) return
                    try {
                      await send.mutateAsync({ receiverId: selectedUserId, content: msgText.trim() })
                      unhideConversation(selectedUserId)
                      setMsgText('')
                    } catch (err: any) {
                      showToast(err.message ?? "Erreur lors de l'envoi du message.")
                    }
                  }} className="p-4 border-t border-gray-100 flex gap-2 flex-shrink-0">
                    <input value={msgText} onChange={e => setMsgText(e.target.value)}
                      placeholder="Votre message..." className="input flex-1" />
                    <button type="submit" disabled={!msgText.trim() || send.isPending}
                      className="btn-primary px-5">Envoyer</button>
                  </form>
                </>
              )}
            </div>
            </div>
          </div>
        )}

        {/* ── AVIS ── */}
        {tab === 'avis' && (
          <div className="max-w-2xl animate-rise-in">
            <Link to="/dashboard/doctor?tab=home"
              className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-sage-600 transition-colors mb-4">
              ← Mon espace
            </Link>
            <div className="mb-6 flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-gray-900">Avis patients</h2>
                <p className="text-sm text-gray-500 mt-1">{reviews.length} avis au total</p>
              </div>
              {avgRating && (
                <div className="bg-white rounded-2xl px-5 py-3 shadow-sm border border-gray-100 text-center">
                  <p className="text-3xl font-bold text-sage-600">{avgRating}</p>
                  <p className="text-xs text-gray-400">/ 5</p>
                </div>
              )}
            </div>
            {reviews.length === 0 ? (
              <div className="bg-white rounded-2xl p-10 text-center border border-gray-100">
                <p className="text-3xl mb-3">⭐</p>
                <p className="text-gray-500 text-sm">Aucun avis pour le moment.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {reviews.map((r: any) => (
                  <div key={r.id} className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <div className="flex gap-0.5">
                          {[...Array(5)].map((_, i) => (
                            <span key={i} className={i < r.rating ? 'text-amber-400' : 'text-gray-200'}>★</span>
                          ))}
                        </div>
                        <span className="text-sm font-medium text-gray-700">
                          {r.profiles?.first_name
                            ? `${r.profiles.first_name}${r.profiles.last_name ? ' ' + r.profiles.last_name[0].toUpperCase() + '.' : ''}`
                            : 'Patient anonyme'}
                        </span>
                      </div>
                      <span className="text-xs text-gray-400">{formatInTimeZone(new Date(r.created_at), PARIS_TZ, 'd MMM yyyy', { locale: fr })}</span>
                    </div>
                    {r.comment && <p className="text-sm text-gray-600">{r.comment}</p>}

                    {r.doctor_reply && replyingToId !== r.id ? (
                      <div className="mt-3 ml-4 pl-3 border-l-2 border-sage-200">
                        <p className="text-xs font-medium text-sage-600 mb-0.5">Votre réponse</p>
                        <p className="text-sm text-gray-600">{r.doctor_reply}</p>
                        <button onClick={() => startReply(r.id, r.doctor_reply)}
                          className="text-xs text-gray-400 hover:text-sage-600 transition-colors mt-1">
                          Modifier
                        </button>
                      </div>
                    ) : replyingToId === r.id ? (
                      <div className="mt-3">
                        <textarea value={replyDraft} onChange={e => setReplyDraft(e.target.value)}
                          rows={2} placeholder="Votre réponse à cet avis..."
                          className="input text-sm w-full" />
                        {replyError && <p className="text-xs text-red-500 mt-1">{replyError}</p>}
                        <div className="flex gap-2 mt-2">
                          <button onClick={() => submitReply(r.id)} disabled={replyToReview.isPending}
                            className="btn-primary text-xs px-3 py-1.5">
                            {replyToReview.isPending ? 'Envoi...' : 'Envoyer'}
                          </button>
                          <button onClick={() => setReplyingToId(null)} className="btn-secondary text-xs px-3 py-1.5">
                            Annuler
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button onClick={() => startReply(r.id)}
                        className="text-xs text-sage-600 hover:underline mt-2">
                        Répondre à cet avis
                      </button>
                    )}
                    <div className="mt-2">
                      <ReportButton targetType="review" targetId={r.id} label="Signaler cet avis"
                        placeholder="Pourquoi cet avis est-il abusif ? (propos injurieux, avis sans rapport avec une consultation...)" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'stats' && !isTabLocked('stats', hasPro) && (
          <div className="max-w-3xl animate-rise-in">
            <Link to="/dashboard/doctor?tab=home"
              className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-sage-600 transition-colors mb-4">
              ← Mon espace
            </Link>
            <h2 className="text-xl font-bold text-gray-900 mb-1">Statistiques</h2>
            <p className="text-sm text-gray-500 mb-6">Un aperçu de votre activité sur la plateforme.</p>

            <DoctorStatsPanel
              appointments={appointments as any}
              availabilities={availabilities}
              reviews={reviews}
              consultationPrice={doctor?.consultation_price ?? 0}
              averageRating={doctor?.average_rating ?? 0}
              reviewCount={doctor?.review_count ?? 0}
              waitlistCount={waitlistCount}
              now={now}
            />
          </div>
        )}
      </div>

      {/* Détail d'un RDV cliqué dans le calendrier partagé du cabinet —
          accessible même pour le RDV d'un confrère, pour pouvoir le
          couvrir (heure, patient/propriétaire, animal, documents joints). */}
      {selectedApptDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setSelectedApptDetail(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl max-w-md w-full p-6 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between mb-4">
              <h3 className="font-bold text-gray-900 text-lg">Détail du rendez-vous</h3>
              <button onClick={() => setSelectedApptDetail(null)} className="text-gray-400 hover:text-gray-600 text-xl leading-none">✕</button>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Date & heure</span>
                <span className="font-medium text-gray-900">
                  {formatInTimeZone(new Date(selectedApptDetail.start_at), PARIS_TZ, "EEEE d MMMM 'à' HH:mm", { locale: fr })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Praticien</span>
                <span className="font-medium text-gray-900">
                  {`${selectedApptDetail.doctors?.profiles?.first_name ?? ''} ${selectedApptDetail.doctors?.profiles?.last_name ?? ''}`.trim()}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Propriétaire</span>
                <span className="font-medium text-gray-900">
                  {`${selectedApptDetail.patientProfile?.first_name ?? ''} ${selectedApptDetail.patientProfile?.last_name ?? ''}`.trim() || '—'}
                </span>
              </div>
              {(selectedApptDetail.animals ?? []).length > 0 && (
                <div className="flex justify-between">
                  <span className="text-gray-500">{selectedApptDetail.animals.length > 1 ? 'Animaux' : 'Animal'}</span>
                  <span className="font-medium text-gray-900">
                    {selectedApptDetail.animals.map((an: any) => an.name).join(', ')}
                  </span>
                </div>
              )}
              {selectedApptDetail.reason && (
                <div className="flex justify-between">
                  <span className="text-gray-500">Motif</span>
                  <span className="font-medium text-gray-900">{selectedApptDetail.reason}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-gray-500">Statut</span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium
                  ${selectedApptDetail.status === 'confirmed' ? 'bg-green-100 text-green-700' :
                    selectedApptDetail.status === 'pending'   ? 'bg-amber-100 text-amber-700' :
                    selectedApptDetail.status === 'cancelled' || selectedApptDetail.status === 'no_show' ? 'bg-red-100 text-red-700' :
                    'bg-gray-100 text-gray-500'}`}>
                  {selectedApptDetail.status === 'confirmed' ? 'Confirmé' : selectedApptDetail.status === 'pending' ? 'En attente' :
                    selectedApptDetail.status === 'completed' ? 'Terminé' : selectedApptDetail.status === 'no_show' ? 'Absent(e)' :
                    selectedApptDetail.status === 'cancelled' ? 'Annulé' : selectedApptDetail.status}
                </span>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-gray-100">
              <p className="text-xs font-semibold text-gray-500 mb-2">📎 Documents joints</p>
              {selectedApptDocuments.length === 0 ? (
                <p className="text-xs text-gray-400">Aucun document joint à ce RDV.</p>
              ) : (
                <div className="space-y-1.5">
                  {selectedApptDocuments.map((d: any) => (
                    <a key={d.id} href={resolveDocUrl(d.file_url)} target="_blank" rel="noopener noreferrer"
                      className="flex items-center gap-2 text-xs text-sage-600 hover:underline bg-gray-50 rounded-lg px-3 py-2">
                      📄 {d.file_name}
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      </div>
      <DoctorMobileTabBar />
    </div>
  )
}
