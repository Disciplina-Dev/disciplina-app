import { createBrowserRouter, Navigate } from "react-router-dom";

import NotFound from "@/pages/NotFound";
import GoogleAuthCallback from "@/pages/GoogleAuthCallback";
import PublicBooking from "@/pages/booking/PublicBooking";
import PublicTest from "@/pages/test/PublicTest";
import Questionnaires from "@/pages/rh/questionnaires/Questionnaires";
import QuestionnaireEditor from "@/pages/rh/questionnaires/QuestionnaireEditor";
import QuestionnaireResults from "@/pages/rh/questionnaires/QuestionnaireResults";
import QuestionnaireAttemptDetail from "@/pages/rh/questionnaires/QuestionnaireAttemptDetail";
import MatchComparator from "@/pages/publicMatch/MatchComparator";
import ExternalAuthenticate from "@/pages/external/ExternalAuthenticate";
import ExternalCvUpload from "@/pages/external/ExternalCvUpload";
import ExternalInterview from "@/pages/external/ExternalInterview";
import LegacyExternalRedirect from "@/pages/external/LegacyExternalRedirect";

import AuthLayout from "@/components/layout/AuthLayout";
import LoginPage from "@/pages/LoginPage";
import RegisterPage from "@/pages/RegisterPage";
import AdminUsers from "@/pages/admin/AdminUsers";
import AdminLayout from "@/components/layout/AdminLayout";

import CommercialLayout from "@/components/layout/CommercialLayout";
import DashboardCommercial from "@/pages/commercial/DashboardCommercial";
import CommercialKpiProfil from "@/pages/commercial/CommercialKpiProfil";
import ListeAB from "@/pages/commercial/ListeAB";
import CreateAB from "@/pages/commercial/CreateAB";
import PortefeuilleEntreprises from "@/pages/commercial/PortefeuilleEntreprises";
import EntreprisePage from "@/pages/commercial/EntreprisePage";
import Sourcing from "@/pages/commercial/sourcing";
import RelanceCommercial from "@/pages/commercial/RelanceCommercial";
import ListeNoire from "@/pages/commercial/ListeNoire";
import QuarantineCompany from "@/pages/commercial/QuarantineCompany";
import AbDriveConfig from "@/pages/commercial/AbDriveConfig";

import RHLayout from "@/components/layout/RHLayout";
import DashboardRH from "@/pages/rh/DashboardRH";
import ListeCandidats from "@/pages/rh/ListeCandidats";
import FicheCandidat from "@/pages/rh/FicheCandidat";
import QuestionnaireAB from "@/pages/rh/QuestionnaireAB";
import NeedsAnalysisList from "@/pages/rh/NeedsAnalysisList";
import Calendrier from "@/pages/rh/Calendrier";
import ABEntreprisesRecues from "@/pages/rh/ABEntreprisesRecues";
import MailTemplates from "@/pages/rh/MailTemplates";
import Relance from "@/pages/rh/Relance";
import DriveConfig from "@/pages/rh/DriveConfig";
import SectorSettings from "@/pages/rh/SectorSettings";
import ExternalAccesPage from "@/pages/rh/ExternalAccesPage";

import PedaLayout from "@/components/layout/PedaLayout";
import DashboardPeda from "@/pages/peda/DashboardPeda";
import SuiviAbsences from "@/pages/peda/SuiviAbsences";
import ListeAlternants from "@/pages/peda/ListeAlternants";
import FicheAlternant from "@/pages/peda/FicheAlternant";
import ListeSessions from "@/pages/peda/ListeSessions";
import FicheSession from "@/pages/peda/FicheSession";
import ListeFormateurs from "@/pages/peda/ListeFormateurs";
import FicheFormateur from "@/pages/peda/FicheFormateur";
import Ruptures from "@/pages/peda/Ruptures";
import Emargements from "@/pages/peda/Emargements";
import EmargementSeance from "@/pages/peda/EmargementSeance";
import Assiduite from "@/pages/peda/Assiduite";
import DriveFormateurs from "@/pages/peda/DriveFormateurs";
import FormateurEmargement from "@/pages/emargement/FormateurEmargement";
import PublicSigning from "@/pages/emargement/PublicSigning";

import EntrepriseLayout from "@/components/layout/EntrepriseLayout";
import DashboardEntreprise from "@/pages/entreprise/DashboardEntreprise";
import FormulaireAB from "@/pages/entreprise/FormulaireAB";
import GestionApprentis from "@/pages/entreprise/GestionApprentis";
import GestionRDV from "@/pages/entreprise/GestionRDV";
import ProfilsMatches from "@/pages/entreprise/ProfilsMatches";

import FormateurLayout from "@/components/layout/FormateurLayout";
import DashboardFormateur from "@/pages/formateur/DashboardFormateur";
import CalendrierFormateur from "@/pages/formateur/CalendrierFormateur";
import DocumentsFormateur from "@/pages/formateur/DocumentsFormateur";

import PublicPortalLayout from "@/components/legal/PublicPortalLayout";
import CguPage from "@/pages/legal/CguPage";
import MentionsLegalesPage from "@/pages/legal/MentionsLegalesPage";
import ConfidentialitePage from "@/pages/legal/ConfidentialitePage";
import CookiesPage from "@/pages/legal/CookiesPage";

import TodoPage from "@/features/todos/TodoPage";
import ProfilePage from "@/pages/profile/ProfilePage";

import { ProtectedRoute } from "@/components/ProtectedRoute";
import { UserRole, Permission } from "@/store/authStore";

export const router = createBrowserRouter([
  {
    element: <AuthLayout />,
    children: [
  {
    path: "/", element: <LoginPage /> },
  // Le choix de région se fait désormais sur la page de login : l'ancien portail
  // ne redirige que pour les onglets et favoris qui pointent encore dessus.
  {
    path: "/portail", element: <Navigate to="/login" replace /> },
  {
    path: "/login", element: <LoginPage /> },
  {
    path: "/auth/google", element: <GoogleAuthCallback /> },
      // Redirections rétro-compatibles vers le nouvel espace admin
      { path: "/register", element: <Navigate to="/admin/utilisateurs/nouveau" replace /> },
      { path: "/utilisateurs", element: <Navigate to="/admin/utilisateurs" replace /> },
    ],
  },
  {
    path: "/admin",
    element: (
      <ProtectedRoute allowedRoles={[UserRole.AD, UserRole.GESTION]}>
        <AdminLayout />
      </ProtectedRoute>
    ),
    handle: { crumb: "Administration" },
    children: [
      { index: true, element: <Navigate to="utilisateurs" replace /> },
      { path: "utilisateurs", element: <AdminUsers />, handle: { crumb: "Utilisateurs" } },
      { path: "utilisateurs/nouveau", element: <RegisterPage />, handle: { crumb: "Créer un utilisateur" } },
    ],
  },
  {
    path: "/commercial",
    element: (
      <ProtectedRoute allowedRoles={[UserRole.COMMERCIAL]}>
        <CommercialLayout />
      </ProtectedRoute>
    ),
    handle: { crumb: "Commercial" },
    children: [
      { index: true, element: <DashboardCommercial />, handle: { crumb: "Tableau de bord" } },
      { path: "kpi/:userId", element: <CommercialKpiProfil />, handle: { crumb: "Profil KPI" } },
      { path: "analyses-besoin", element: <ListeAB />, handle: { crumb: "Analyses de besoin" } },
      { path: "analyses-besoin/nouvelle", element: <CreateAB />, handle: { crumb: "Nouvelle analyse" } },
      { path: "portefeuille", element: <PortefeuilleEntreprises />, handle: { crumb: "Portefeuille" } },
      {
        path: "portefeuille/:slug",
        element: <EntreprisePage />,
        handle: {
          crumb: ({ params }: { params: Record<string, string | undefined> }) =>
            params.slug ? decodeURIComponent(params.slug) : "Entreprise",
        },
      },
      { path: "liste-noire", element: <ListeNoire />, handle: { crumb: "Liste noire" } },
      {
        path: "quarantaine",
        element: (
          <ProtectedRoute allowedRoles={[UserRole.COMMERCIAL]} minPermission={Permission.RESPONSABLE}>
            <QuarantineCompany />
          </ProtectedRoute>
        ),
        handle: { crumb: "Quarantaine" },
      },
      { path: "sourcing", element: <Sourcing />, handle: { crumb: "Sourcing SIRET" } },
      { path: "mail", element: <MailTemplates scope="commercial" />, handle: { crumb: "Modèles mail" } },
      { path: "relance", element: <RelanceCommercial />, handle: { crumb: "Relances" } },
      { path: "todos", element: <TodoPage />, handle: { crumb: "Mes tâches" } },
      { path: "profil", element: <ProfilePage />, handle: { crumb: "Mon profil" } },
      {
        path: "config-drive",
        element: (
            <ProtectedRoute allowedRoles={[UserRole.AD, UserRole.GESTION]}>
              <AbDriveConfig />
            </ProtectedRoute>
        ),
        handle: { crumb: "Dossiers Drive" },
      },
    ],
  },
  {
    path: "/rh",
    element: (
      <ProtectedRoute allowedRoles={[UserRole.RH]}>
        <RHLayout />
      </ProtectedRoute>
    ),
    handle: { crumb: "Espace RH" },
    children: [
      { index: true, element: <DashboardRH />, handle: { crumb: "Tableau de bord" } },
      { path: "candidats", element: <ListeCandidats />, handle: { crumb: "Candidats" } },
      { path: "candidats/:id", element: <FicheCandidat />, handle: { crumb: "Fiche candidat" } },
      { path: "candidats/:id/questionnaire", element: <QuestionnaireAB />, handle: { crumb: "Questionnaire" } },
      { path: "matching", element: <NeedsAnalysisList />, handle: { crumb: "Matching" } },
      { path: "external-access", element: <ExternalAccesPage />, handle: { crumb: "Accès externes" } },
      { path: "questionnaires", element: <Questionnaires />, handle: { crumb: "Questionnaires" } },
      { path: "questionnaires/resultats", element: <QuestionnaireResults />, handle: { crumb: "Résultats des tests" } },
      { path: "questionnaires/resultats/:attemptId", element: <QuestionnaireAttemptDetail />, handle: { crumb: "Détail du passage" } },
      { path: "questionnaires/:id", element: <QuestionnaireEditor />, handle: { crumb: "Éditeur" } },
      { path: "calendrier", element: <Calendrier />, handle: { crumb: "Calendrier" } },
      { path: "analyses-besoin", element: <ABEntreprisesRecues />, handle: { crumb: "Analyses de besoin" } },
      { path: "mail", element: <MailTemplates scope="rh" />, handle: { crumb: "Modèles mail" } },
      { path: "relance", element: <Relance />, handle: { crumb: "Relance" } },
      { path: "todos", element: <TodoPage />, handle: { crumb: "Mes tâches" } },
      { path: "profil", element: <ProfilePage />, handle: { crumb: "Mon profil" } },
      {
        path: "config-drive",
        element: (
            <ProtectedRoute allowedRoles={[UserRole.AD, UserRole.GESTION]}>
              <DriveConfig />
            </ProtectedRoute>
        ),
        handle: { crumb: "Dossiers Drive" },
      },
      {
        path: "config-secteurs",
        element: (
            <ProtectedRoute allowedRoles={[UserRole.AD, UserRole.GESTION]}>
              <SectorSettings />
            </ProtectedRoute>
        ),
        handle: { crumb: "Lieux par secteur" },
      },
    ],
  },
  {
    path: "/peda",
    element: (
      <ProtectedRoute allowedRoles={[UserRole.PEDA, UserRole.AD, UserRole.GESTION]}>
        <PedaLayout />
      </ProtectedRoute>
    ),
    handle: { crumb: "Espace Pédagogique" },
    children: [
      { index: true, element: <SuiviAbsences />, handle: { crumb: "Suivi absences" } },
      { path: "dashboard", element: <DashboardPeda />, handle: { crumb: "Tableau de bord" } },
      { path: "alternants", element: <ListeAlternants />, handle: { crumb: "Alternants" } },
      { path: "alternants/:id", element: <FicheAlternant />, handle: { crumb: "Fiche alternant" } },
      { path: "sessions", element: <ListeSessions />, handle: { crumb: "Sessions" } },
      { path: "sessions/:id", element: <FicheSession />, handle: { crumb: "Fiche session" } },
      { path: "formateurs", element: <ListeFormateurs />, handle: { crumb: "Formateurs" } },
      { path: "formateurs/:id", element: <FicheFormateur />, handle: { crumb: "Fiche formateur" } },
      { path: "ruptures", element: <Ruptures />, handle: { crumb: "Ruptures" } },
      { path: "emargements", element: <Emargements />, handle: { crumb: "Émargements" } },
      { path: "emargements/:id", element: <EmargementSeance />, handle: { crumb: "Feuille d’émargement" } },
      { path: "assiduite", element: <Assiduite />, handle: { crumb: "Assiduité" } },
      { path: "mail", element: <MailTemplates scope="peda" />, handle: { crumb: "Modèles mail" } },
      {
        path: "parametres/drive-formateurs",
        element: <DriveFormateurs />,
        handle: { crumb: "Dossiers Drive formateurs" },
      },
      { path: "profil", element: <ProfilePage />, handle: { crumb: "Mon profil" } },
    ],
  },
  {
    path: "/entreprise",
    element: (
      <ProtectedRoute allowedRoles={[UserRole.ENTREPRISE]}>
        <EntrepriseLayout />
      </ProtectedRoute>
    ),
    handle: { crumb: "Espace Entreprise" },
    children: [
      { index: true, element: <DashboardEntreprise />, handle: { crumb: "Tableau de bord" } },
      { path: "analyse-besoin", element: <FormulaireAB />, handle: { crumb: "Analyse de besoin" } },
      { path: "apprentis", element: <GestionApprentis />, handle: { crumb: "Apprentis" } },
      { path: "rendez-vous", element: <GestionRDV />, handle: { crumb: "Rendez-vous" } },
      { path: "profils", element: <ProfilsMatches />, handle: { crumb: "Profils" } },
    ],
  },
  // Espace des intervenants : comptes créés par le Peda (voir AUDIT_FORMATEUR.md
  // — tableau de bord, planning, documents livrés ; liste « Mes séances » à venir).
  {
    path: "/formateur",
    element: (
      <ProtectedRoute allowedRoles={[UserRole.FORMATEUR]}>
        <FormateurLayout />
      </ProtectedRoute>
    ),
    handle: { crumb: "Espace Formateur" },
    children: [
      { index: true, element: <DashboardFormateur />, handle: { crumb: "Tableau de bord" } },
      { path: "calendrier", element: <CalendrierFormateur />, handle: { crumb: "Mon planning" } },
      { path: "documents", element: <DocumentsFormateur />, handle: { crumb: "Mes documents" } },
    ],
  },
  // Portails accessibles par lien signé — encadrés par les mentions légales
  {
    element: <PublicPortalLayout />,
    children: [
      {
        path: "/booking/:slug",
        element: <PublicBooking />,
      },
      {
        // Questionnaire interne (remplace ClassMarker) : lien / QR code candidat.
        path: "/test/:token",
        element: <PublicTest />,
      },
      {
        // Émargement : lien reçu par le formateur (gestion de la feuille).
        path: "/emargement/formateur/:token",
        element: <FormateurEmargement />,
      },
      {
        // Émargement : QR code scanné par l'alternant (confirmation de présence).
        path: "/emargement/sign/:token",
        element: <PublicSigning />,
      },
      {
        path: "/external/authenticate",
        element: <ExternalAuthenticate />,
      },
      {
        path: "/external/matching/:signature",
        element: <MatchComparator />,
      },
      {
        path: "/external/interview/:signature",
        element: <ExternalInterview />,
      },
      {
        path: "/external/cv-import/:signature",
        element: <ExternalCvUpload />,
      },
    ],
  },
  // Pages légales — accessibles sans authentification
  {
    path: "/legal/cgu",
    element: <CguPage />,
  },
  {
    path: "/legal/cgu/:audience",
    element: <CguPage />,
  },
  {
    path: "/legal/mentions",
    element: <MentionsLegalesPage />,
  },
  {
    path: "/legal/confidentialite",
    element: <ConfidentialitePage />,
  },
  {
    path: "/legal/cookies",
    element: <CookiesPage />,
  },
  // Redirections rétro-compatibles vers l'espace légal
  { path: "/legal", element: <Navigate to="/legal/mentions" replace /> },
  { path: "/privacy", element: <Navigate to="/legal/confidentialite" replace /> },
  { path: "/cgu", element: <Navigate to="/legal/cgu" replace /> },
  // Liens externes au format pré-migration (emails déjà envoyés) → entrée d'authentification
  { path: "/public/match/:signature", element: <LegacyExternalRedirect /> },
  { path: "/public/interview/:signature", element: <LegacyExternalRedirect /> },
  { path: "/public/cv-import/:signature", element: <LegacyExternalRedirect /> },
  {
    path: "*",
    element: <NotFound />,
  },
]);
