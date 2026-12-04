import { gql } from 'urql'

export const GET_SALE_PERSONS = gql`
  query GetSalePersons {
    salePersons {
      id
      email
      firstName
      lastName
    }
  }
`

export const GET_RH_USERS = gql`
  query GetRhUsers {
    rhUsers {
      id
      email
      firstName
      lastName
    }
  }
`

export const GET_SALE_PERSON = gql`
  query GetSalePerson($id: Int!) {
    salePerson(id: $id) {
      id
      email
      firstName
      lastName
    }
  }
`

export const GET_COMPANY_OPTIONS = gql`
  query GetCompanyOptions {
    companyOptions {
      id
      name
    }
  }
`

export const GET_COMPANIES = gql`
  query GetCompanies($first: Int, $after: String, $search: String, $filters: CompanyFiltersInput) {
    companies(first: $first, after: $after, search: $search, filters: $filters) {
      edges {
        cursor
        node {
          company {
            id
            userID
            legalReferent
            name
            phone
            email
            address
            sector
            mainActivity
            siret
            siren
            idcc
            ape
            notes
            conclusion
            status
            relanceDate
            createdAt
            relanceType
            relanceTemplateId
            relanceChannel
          }
          salePerson {
            id
            email
            firstName
            lastName
          }
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
      totalCount
    }
  }
`

export const GET_COMPANIES_BY_SIREN = gql`
  query GetCompaniesBySiren($first: Int, $after: String, $filters: CompanyFiltersInput) {
    companiesBySiren(first: $first, after: $after, filters: $filters) {
      edges {
        cursor
        node {
          siren
          count
          companies {
            id
            userID
            legalReferent
            name
            phone
            email
            address
            sector
            mainActivity
            siret
            siren
            idcc
            ape
            notes
            conclusion
            status
            relanceDate
            createdAt
            relanceType
            relanceTemplateId
            relanceChannel
          }
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
      totalCount
    }
  }
`

export const GET_COMPANY_STATS = gql`
  query GetCompanyStats($year: Int!) {
    companyStats(year: $year) {
      current {
        userID
        status
        count
      }
      byPeriod {
        userID
        status
        week
        month
        count
      }
      years
    }
  }
`

export const GET_COMPANY = gql`
  query GetCompany($id: Int!) {
    company(id: $id) {
      company {
        id
        userID
        legalReferent
        name
        phone
        email
        address
        sector
        mainActivity
        siret
        siren
        idcc
        ape
        notes
        conclusion
        status
        relanceDate
        createdAt
        relanceType
        relanceTemplateId
        relanceChannel
      }
      salePerson {
        id
        email
        firstName
        lastName
      }
    }
  }
`

export const GET_COMPANY_BY_SIRET = gql`
  query GetCompanyBySiret($siret: String!) {
    companyBySiret(siret: $siret) {
      id
      userID
      legalReferent
      name
      phone
      email
      address
      sector
      mainActivity
      siret
      idcc
      ape
      notes
      conclusion
      status
    }
  }
`

export const GET_COMPANIES_BY_COMMERCIAL = gql`
  query GetCompaniesByCommercial($userID: Int!) {
    companyByCommercial(userID: $userID) {
      company {
        id
        userID
        name
        phone
        email
        address
        sector
        mainActivity
        siret
        idcc
        ape
        notes
        conclusion
        status
      }
      salePerson {
        id
        email
        firstName
        lastName
      }
    }
  }
`

export const CREATE_COMPANY = gql`
  mutation CreateCompany($input: CompanyInput!) {
    createCompany(input: $input) {
      id
      userID
      legalReferent
      name
      phone
      email
      address
      sector
      mainActivity
      siret
      idcc
      ape
      notes
      conclusion
      status
      relanceDate
      relanceType
      relanceTemplateId
      relanceChannel
    }
  }
`

export const UPDATE_COMPANY = gql`
  mutation UpdateCompany($id: Int!, $input: CompanyInput!) {
    updateCompany(id: $id, input: $input) {
      id
      userID
      legalReferent
      name
      phone
      email
      address
      sector
      mainActivity
      siret
      idcc
      ape
      notes
      conclusion
      status
      relanceDate
      relanceType
      relanceTemplateId
      relanceChannel
    }
  }
`

export const DELETE_COMPANY = gql`
  mutation DeleteCompany($id: Int!) {
    deleteCompany(id: $id)
  }
`

export const BLACKLIST_COMPANY = gql`
  mutation BlacklistCompany($id: Int!, $reason: String!, $allBlacklist: Boolean!) {
    blacklistCompany(id: $id, reason: $reason, allBlacklist: $allBlacklist)
  }
`

export const BLACKLIST_AND_CLEANUP_COMPANY = gql`
  mutation DeleteAndBlacklistCompany($companyId: Int!, $reason: String!, $allBlacklist: Boolean!) {
    deleteAndBlacklistCompany(companyId: $companyId, reason: $reason, allBlacklist: $allBlacklist)
  }
`

export const GET_BLACKLISTED_COMPANIES = gql`
  query GetBlacklistedCompanies($first: Int, $after: String, $search: String) {
    blacklistedCompanies(first: $first, after: $after, search: $search) {
      edges {
        cursor
        node {
          id
          userID
          legalReferent
          name
          phone
          email
          address
          sector
          mainActivity
          siret
          idcc
          ape
          notes
          conclusion
          status
          relanceDate
          createdAt
          relanceType
          relanceTemplateId
          relanceChannel
          allBlacklist
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
    }
  }
`

export const UNBLACKLIST_COMPANY = gql`
  mutation UnblacklistCompany($id: Int!) {
    unblacklistCompany(id: $id)
  }
`

export const GET_COMPANY_CONFLICTS = gql`
  query GetCompanyConflicts($first: Int, $after: String, $search: String, $conflictType: String) {
    companyConflicts(first: $first, after: $after, search: $search, conflictType: $conflictType) {
      edges {
        cursor
        node {
          id
          userID
          legalReferent
          name
          phone
          email
          address
          sector
          mainActivity
          siret
          idcc
          ape
          notes
          conclusion
          status
          relanceDate
          createdAt
          relanceType
          relanceTemplateId
          relanceChannel
          candidateUserIds
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
    }
  }
`

export const UPDATE_COMPANY_CONFLICT = gql`
  mutation UpdateCompanyConflict($id: Int!, $input: CompanyConflictInput!) {
    updateCompanyConflict(id: $id, input: $input) {
      id
      userID
      legalReferent
      name
      phone
      email
      address
      sector
      mainActivity
      siret
      idcc
      ape
      notes
      conclusion
    }
  }
`

export const RESOLVE_COMPANY_CONFLICT = gql`
  mutation ResolveCompanyConflict($id: Int!) {
    resolveCompanyConflict(id: $id) {
      id
    }
  }
`

export const DELETE_COMPANY_CONFLICT = gql`
  mutation DeleteCompanyConflict($id: Int!) {
    deleteCompanyConflict(id: $id)
  }
`

export const DELETE_COMPANY_CONFLICTS_BY_TYPE = gql`
  mutation DeleteCompanyConflictsByType($conflictType: String!) {
    deleteCompanyConflictsByType(conflictType: $conflictType)
  }
`

// ─── Candidats (MongoDB) ─────────────────────────────────────────────────────

const CANDIDATE_FIELDS = gql`
  fragment CandidateFields on Candidate {
    id
    owner {
      userId
      name
      sector
    }
    status
    writtenTestScore
    testAverage
    testFailurePending
    tpTypes
    trainingSite
    trainingSites
    immersionCompanyId
    immersionCompanyName
    immersionStartDate
    immersionEndDate
    immersionConventionNumber
    contractOfferId
    contractCompanyId
    contractCompanyName
    contractStartDate
    contractTrialEndDate
    contractSessionId
    contractSessionName
    skillsAssessment {
      competence
      level
    }
    identity {
      fullName
      avatarUpdatedAt
      driveAvatarFileId
      email
      phone
      drivingLicenseB
      hasVehicle
      age
      city
      pshReferralRequest
    }
    education {
      schoolLevel
    }
    profile {
      frenchLevel
      englishLevel
      qualities
    }
    synthesis {
      feasibilityConclusion
    }
    professionalProjects {
      careerObjectives
      apprenticeshipMotivation
    }
    background {
      lastDiploma
      lastDiplomaPrepared
    }
    pdfLink
    photoLink
    createdAt
    lastRelanceAt
    relanceResponseAt
    relanceCount
    relanceHistory {
      sentAt
      kind
      templateId
      subject
      sentBy
      responseAt
      answer
    }
  }
`

export const GET_CANDIDATE_STATS = gql`
  query GetCandidateStats($sectors: [String!]) {
    candidateStats(sectors: $sectors) {
      total
      byStatus { key count }
      byTpType { key count }
      byTrainingSite { key count }
      byTpAndStatus { tpType status count }
    }
  }
`

export const GET_CANDIDATES = gql`
  query GetCandidates {
    candidates {
      ...CandidateFields
    }
  }
  ${CANDIDATE_FIELDS}
`

export const GET_CANDIDATES_PAGE = gql`
  query GetCandidatesPage($first: Int, $after: String, $search: String, $searchField: CandidateSearchField, $filters: CandidateFiltersInput) {
    candidatesPage(first: $first, after: $after, search: $search, searchField: $searchField, filters: $filters) {
      edges {
        cursor
        node {
          ...CandidateFields
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
      totalCount
    }
  }
  ${CANDIDATE_FIELDS}
`

export const CREATE_CANDIDATE_DRIVE_FOLDER = gql`
  mutation CreateCandidateDriveFolder($id: String!) {
    createCandidateDriveFolder(id: $id) {
      id
      pdfLink
      driveFolderId
    }
  }
`

export const GET_DRIVE_FOLDER_CONFIG = gql`
  query DriveFolderConfig {
    driveFolderConfig {
      rootFolderId
      tpFolders {
        tp
        region
        folderId
      }
    }
  }
`

export const UPDATE_DRIVE_FOLDER_CONFIG = gql`
  mutation UpdateDriveFolderConfig($input: DriveFolderConfigInput!) {
    updateDriveFolderConfig(input: $input) {
      rootFolderId
      tpFolders {
        tp
        region
        folderId
      }
    }
  }
`

export const GET_AB_DRIVE_CONFIG = gql`
  query AbDriveConfig {
    abDriveConfig {
      sectorFolders {
        sector
        kind
        folderId
      }
    }
  }
`

export const UPDATE_AB_DRIVE_CONFIG = gql`
  mutation UpdateAbDriveConfig($input: AbDriveConfigInput!) {
    updateAbDriveConfig(input: $input) {
      sectorFolders {
        sector
        kind
        folderId
      }
    }
  }
`

export const CHECK_CANDIDATE_EMAIL = gql`
  query CandidateByEmail($email: String!) {
    candidateByEmail(email: $email) {
      exists
      id
      fullName
    }
  }
`

export const UNMASK_SSN = gql`
  query UnmaskCandidateSsn($id: String!) {
    unmaskCandidateSsn(id: $id)
  }
`

export const GET_CANDIDATE_BY_ID = gql`
  query GetCandidateById($id: String!) {
    candidate(id: $id) {
      id
      owner {
        userId
        name
        sector
      }
      status
      writtenTestScore
      testAverage
      testFailurePending
      tpTypes
      trainingSite
      trainingSites
      immersionAgreement
      immersionStartDate
      immersionEndDate
      immersionCompanyId
      immersionCompanyName
      immersionConventionNumber
      immersionSchedule { day morningStartHour morningEndHour afternoonStartHour afternoonEndHour }
      contractOfferId
      contractCompanyId
      contractCompanyName
      contractStartDate
      contractTrialEndDate
      contractSessionId
      contractSessionName
      desiredSectors
      expectedCompanySkills
      identity {
        fullName
        socialSecurityNumber
        avatarUpdatedAt
        driveAvatarFileId
        email
        phone
        dateOfBirth
        placeOfBirth
        age
        sex
        address
        postalCode
        city
        drivingLicenseB
        hasVehicle
        transportMeans
        pshReferralRequest
        hadApprenticeshipContract
        apprenticeshipContractDetails
        description
        descriptionLocked
      }
      emergencyContact { lastName firstName relationship phone email }
      consentments { dataProcessing dataSharing aiProcessing photoProcessing consentDate consentVersion }
      education {
        schoolLevel
        justification
      }
      support {
        franceTravailRegistered
        franceTravailAgency
        missionLocaleRegistered
        missionLocaleCity
      }
      background {
        lastDiploma
        lastDiplomaPrepared
        previousTrainings
        professionalExperiences {
          position
          company
          duration
          responsibilities
        }
      }
      profile {
        frenchLevel
        englishLevel
        otherLanguages
        strengthsAndImprovements
        qualities
        defects
        digitalSkills
        readyForChallenges
        hobbies
      }
      professionalProjects {
        careerObjectives
        desiredSkills
        apprenticeshipMotivation
        trainingExpectations
      }
      synthesis {
        feasibilityConclusion
        pathwayRelevance
        specialNeeds
        pedagogicalRecommendations {
          officeToolsReinforcement
          writtenCommunicationSupport
          oralConfidenceDevelopment
          timeManagementSupport
          professionalPostureWork
          enhancedCompanyImmersion
          pshSpecificSupport
          individualFollowUp
          languageTraining
          stressManagementFollowUp
        }
        otherRecommendations
        importantNote
        location
        date
        candidateSignature
        interviewedBy
      }
      skillsAssessment {
        competence
        level
      }
      jobInfo {
        domainMotivation
        questionsConcerns
        availabilityDate
        geographicMobility
        weekendWork
        discoverySource
        jobSearchPlatforms
      }
      pdfLink
      cvLink
      driveFolderId
      photoLink
      filizFolderId
      createdAt
    }
  }
`

export const GET_CANDIDATE_CV_STATUS = gql`
  query GetCandidateCvStatus($id: String!) {
    candidate(id: $id) {
      id
      cvLink
    }
  }
`

export const UPDATE_CANDIDATE = gql`
  mutation UpdateCandidate($id: String!, $input: UpdateCandidateInput!) {
    updateCandidate(id: $id, input: $input) {
      id
      status
      tpTypes
      trainingSite
      trainingSites
      immersionAgreement
      immersionStartDate
      immersionEndDate
      immersionCompanyId
      immersionCompanyName
      immersionConventionNumber
      immersionSchedule { day morningStartHour morningEndHour afternoonStartHour afternoonEndHour }
      contractOfferId
      contractCompanyId
      contractCompanyName
      contractStartDate
      contractTrialEndDate
      contractSessionId
      contractSessionName
      desiredSectors
      expectedCompanySkills
      skillsAssessment {
        competence
        level
      }
      identity {
        fullName
        socialSecurityNumber
        avatarUpdatedAt
        driveAvatarFileId
        email
        phone
        dateOfBirth
        placeOfBirth
        age
        sex
        address
        postalCode
        city
        drivingLicenseB
        hasVehicle
        transportMeans
        pshReferralRequest
        hadApprenticeshipContract
        apprenticeshipContractDetails
        description
        descriptionLocked
      }
      emergencyContact { lastName firstName relationship phone email }
      consentments { dataProcessing dataSharing aiProcessing photoProcessing consentDate consentVersion }
      education {
        schoolLevel
        justification
      }
      support {
        franceTravailRegistered
        franceTravailAgency
        missionLocaleRegistered
        missionLocaleCity
      }
      profile {
        frenchLevel
        englishLevel
        otherLanguages
        strengthsAndImprovements
        qualities
        defects
        digitalSkills
        readyForChallenges
        hobbies
      }
      jobInfo {
        availabilityDate
      }
      synthesis {
        feasibilityConclusion
        pathwayRelevance
        specialNeeds
        pedagogicalRecommendations {
          officeToolsReinforcement
          writtenCommunicationSupport
          oralConfidenceDevelopment
          timeManagementSupport
          professionalPostureWork
          enhancedCompanyImmersion
          pshSpecificSupport
          individualFollowUp
          languageTraining
          stressManagementFollowUp
        }
        otherRecommendations
        importantNote
        location
        date
        candidateSignature
        interviewedBy
      }
      professionalProjects {
        careerObjectives
        desiredSkills
        apprenticeshipMotivation
        trainingExpectations
      }
      background {
        lastDiploma
        lastDiplomaPrepared
        previousTrainings
        professionalExperiences {
          position
          company
          duration
          responsibilities
        }
      }
      jobInfo {
        domainMotivation
        questionsConcerns
        availabilityDate
        geographicMobility
        weekendWork
        discoverySource
        jobSearchPlatforms
      }
      pdfLink
      createdAt
    }
  }
`

export const UPDATE_CANDIDATE_DESCRIPTION = gql`
  mutation UpdateCandidateDescription($id: String!, $description: String, $descriptionLocked: Boolean) {
    updateCandidateDescription(id: $id, description: $description, descriptionLocked: $descriptionLocked) {
      id
      identity {
        description
        descriptionLocked
      }
    }
  }
`

export const CREATE_CANDIDATE = gql`
  mutation CreateCandidate($input: CreateCandidateInput!) {
    createCandidate(input: $input) {
      id
      status
      tpTypes
      trainingSite
      trainingSites
      skillsAssessment {
        competence
        level
      }
      identity {
        fullName
        avatarUpdatedAt
        driveAvatarFileId
        email
        phone
        drivingLicenseB
        hasVehicle
        age
        sex
        description
        descriptionLocked
      }
      emergencyContact { lastName firstName relationship phone email }
      consentments { dataProcessing dataSharing aiProcessing photoProcessing consentDate consentVersion }
      education {
        schoolLevel
      }
      profile {
        frenchLevel
        englishLevel
        qualities
      }
      synthesis {
        feasibilityConclusion
      }
      professionalProjects {
        careerObjectives
        apprenticeshipMotivation
      }
      background {
        lastDiploma
        lastDiplomaPrepared
      }
      pdfLink
      createdAt
    }
  }
`

export const GET_CANDIDATE_FULL = gql`
  query GetCandidateFull($id: String!) {
    candidate(id: $id) {
      id
      owner {
        userId
        name
        sector
      }
      status
      tpTypes
      trainingSite
      trainingSites
      immersionAgreement
      immersionStartDate
      immersionEndDate
      immersionCompanyId
      immersionCompanyName
      immersionConventionNumber
      immersionSchedule { day morningStartHour morningEndHour afternoonStartHour afternoonEndHour }
      contractOfferId
      contractCompanyId
      contractCompanyName
      contractStartDate
      contractTrialEndDate
      contractSessionId
      contractSessionName
      desiredSectors
      expectedCompanySkills
      identity {
        fullName
        socialSecurityNumber
        avatarUpdatedAt
        driveAvatarFileId
        email
        phone
        dateOfBirth
        placeOfBirth
        departmentOfBirth
        bornInFrance
        nationality
        residencePermit
        age
        sex
        address
        postalCode
        city
        country
        drivingLicenseB
        hasVehicle
        transportMeans
        pshReferralRequest
        hadApprenticeshipContract
        apprenticeshipContractDetails
        description
        descriptionLocked
      }
      emergencyContact { lastName firstName relationship phone email }
      consentments { dataProcessing dataSharing aiProcessing photoProcessing consentDate consentVersion }
      education { schoolLevel justification }
      support {
        franceTravailRegistered
        franceTravailAgency
        missionLocaleRegistered
        missionLocaleCity
      }
      background {
        lastDiploma
        lastDiplomaPrepared
        previousTrainings
        professionalExperiences { position duration responsibilities company }
      }
      profile {
        frenchLevel
        englishLevel
        otherLanguages
        strengthsAndImprovements
        qualities
        defects
        digitalSkills
        readyForChallenges
        hobbies
      }
      professionalProjects {
        careerObjectives
        desiredSkills
        apprenticeshipMotivation
        trainingExpectations
      }
      skillsAssessment { competence level }
      jobInfo {
        domainMotivation
        questionsConcerns
        availabilityDate
        geographicMobility
        weekendWork
        discoverySource
        jobSearchPlatforms
      }
      synthesis {
        feasibilityConclusion
        pathwayRelevance
        specialNeeds
        pedagogicalRecommendations {
          officeToolsReinforcement
          writtenCommunicationSupport
          oralConfidenceDevelopment
          timeManagementSupport
          professionalPostureWork
          enhancedCompanyImmersion
          pshSpecificSupport
          individualFollowUp
          languageTraining
          stressManagementFollowUp
        }
        otherRecommendations
        importantNote
        location
        date
        candidateSignature
        interviewedBy
      }
      pdfLink
      createdAt
    }
  }
`

export const MATCH_CANDIDATE = gql`
  query MatchCandidate($id: String!) {
    matchCandidate(id: $id) {
      id
      matchedOffers {
        id
        needsAnalysisId
        companyName
        sector
        localisation
        desiredTp {
          tpType
          missions
          descriptionMissions
        }
        ageRange
        status
        title
        jobRole
      }
    }
  }
`

export const UPDATE_CANDIDATE_FULL = gql`
  mutation UpdateCandidateFull($id: String!, $input: UpdateCandidateInput!) {
    updateCandidate(id: $id, input: $input) {
      id
      status
      tpTypes
      trainingSite
      trainingSites
      immersionAgreement
      immersionStartDate
      immersionEndDate
      immersionCompanyId
      immersionCompanyName
      immersionConventionNumber
      immersionSchedule { day morningStartHour morningEndHour afternoonStartHour afternoonEndHour }
      contractOfferId
      contractCompanyId
      contractCompanyName
      contractStartDate
      contractTrialEndDate
      contractSessionId
      contractSessionName
      desiredSectors
      expectedCompanySkills
      identity {
        fullName
        socialSecurityNumber
        avatarUpdatedAt
        driveAvatarFileId
        email
        phone
        dateOfBirth
        placeOfBirth
        age
        sex
        address
        postalCode
        city
        drivingLicenseB
        hasVehicle
        transportMeans
        pshReferralRequest
        hadApprenticeshipContract
        apprenticeshipContractDetails
        description
        descriptionLocked
      }
      emergencyContact { lastName firstName relationship phone email }
      consentments { dataProcessing dataSharing aiProcessing photoProcessing consentDate consentVersion }
      education {
        schoolLevel
        justification
      }
      support {
        franceTravailRegistered
        franceTravailAgency
        missionLocaleRegistered
        missionLocaleCity
      }
      background {
        lastDiploma
        lastDiplomaPrepared
        previousTrainings
        professionalExperiences {
          position
          company
          duration
          responsibilities
        }
      }
      profile {
        frenchLevel
        englishLevel
        otherLanguages
        strengthsAndImprovements
        qualities
        defects
        digitalSkills
        readyForChallenges
        hobbies
      }
      professionalProjects {
        careerObjectives
        desiredSkills
        apprenticeshipMotivation
        trainingExpectations
      }
      skillsAssessment {
        competence
        level
      }
      jobInfo {
        domainMotivation
        questionsConcerns
        availabilityDate
        geographicMobility
        weekendWork
        discoverySource
        jobSearchPlatforms
      }
      synthesis {
        feasibilityConclusion
        pathwayRelevance
        specialNeeds
        pedagogicalRecommendations {
          officeToolsReinforcement
          writtenCommunicationSupport
          oralConfidenceDevelopment
          timeManagementSupport
          professionalPostureWork
          enhancedCompanyImmersion
          pshSpecificSupport
          individualFollowUp
          languageTraining
          stressManagementFollowUp
        }
        otherRecommendations
        importantNote
        location
        date
        candidateSignature
        interviewedBy
      }
      pdfLink
      createdAt
    }
  }
`

// ─── Authentication ──────────────────────────────────────────────────────────

export const LOGIN_USER = gql`
  mutation LoginUser($email: String!, $passwordPlain: String!) {
    login(email: $email, passwordPlain: $passwordPlain) {
      token
      user {
        id
        email
        firstName
        lastName
        role
        sectors
      }
    }
  }
`

export const REGISTER_USER = gql`
  mutation RegisterUser(
    $email: String!
    $firstName: String!
    $lastName: String!
    $passwordPlain: String!
    $role: UserRole!
    $sectors: [String!]
  ) {
    register(
      email: $email
      firstName: $firstName
      lastName: $lastName
      passwordPlain: $passwordPlain
      role: $role
      sectors: $sectors
    ) {
      id
      email
      firstName
      lastName
      role
      sectors
    }
  }
`

// ─── Offers / Matching ─────────────────────────────────────────────────────────

export const GET_OFFERS = gql`
  query GetOffers {
    offers {
      id
      needsAnalysisId
      companyInfos { id name activities }
      companyName
      ageRange
      desiredTp {
        tpType
        missions
        descriptionMissions
        otherDescriptionMissions
        otherMissions
      }
      desiredSex
      drivingLicencseB
      hasVehicle
      professionalExperience
      status
      localisation
      sector
      schedule { day startHour endHour }
    }
  }
`

export const GET_OFFER_COMPANY_INFO = gql`
  query OfferCompanyInfo($offerId: String!) {
    offerCompanyInfo(offerId: $offerId) {
      companyName
      company {
        id
        name
        legalReferent
        phone
        email
        address
        sector
        mainActivity
        siret
        idcc
        ape
        notes
        conclusion
        status
      }
    }
  }
`

export const MATCH_OFFER = gql`
  query MatchOffer($id: String!) {
    matchOffer(id: $id) {
      id
      needsAnalysisId
      companyInfos { id name address email activities }
      companyName
      ageRange
      desiredTp {
        tpType
        missions
        descriptionMissions
        otherDescriptionMissions
        otherMissions
      }
      desiredSex
      drivingLicencseB
      hasVehicle
      professionalExperience
      status
      isActive
      localisation
      sector
      softSkills
      schedule { day startHour endHour }
      matchedCandidate {
        id
        fullName
        age
        sex
        city
        email
        phone
        status
        description
        identityDescription
        descriptionLocked
        comment
        cvWebview
        hasCv
        isRupture
        interviewLocation
        bookedInterviewSlot
        interviewConclusion
        immersionStartDate
        immersionEndDate
        immersionLocation
        immersionConclusion
      }
      suggestedCandidates {
        id
        fullName
        age
        sex
        city
        email
        phone
        hasCv
        isRupture
      }
      interviewSlots
      interviewLocation
      title
      jobRole
      relaxedCriteria
      salerInfo {
        id
        email
      }
      referents {
        isSame
        legalReferents {
          name
          phone
          email
          function
        }
        recruitmentReferents {
          name
          phone
          email
          function
        }
      }
    }
  }
`

export const CREATE_MATCH_SESSION = gql`
  mutation CreateMatchSession($offerId: String!, $companyEmail: String!, $candidates: [ProposedCandidateInput!]!, $templateId: String, $cc: [String!]) {
    createMatchSession(offerId: $offerId, companyEmail: $companyEmail, candidates: $candidates, templateId: $templateId, cc: $cc)
  }
`

export const DISMISS_SUGGESTED_CANDIDATE = gql`
  mutation DismissSuggestedCandidate($offerId: String!, $candidateId: String!) {
    dismissSuggestedCandidate(offerId: $offerId, candidateId: $candidateId) {
      id
    }
  }
`

export const ADD_CANDIDATE_TO_OFFER = gql`
  mutation AddCandidateToOffer($offerId: String!, $candidateId: String!) {
    addCandidateToOffer(offerId: $offerId, candidateId: $candidateId) {
      id
      status
      matchedCandidate {
        id
        fullName
        age
        sex
        city
        email
        phone
        status
        description
        identityDescription
        descriptionLocked
        cvWebview
        hasCv
        isRupture
      }
    }
  }
`

export const ADD_MANUAL_PROPOSED_CANDIDATE = gql`
  mutation AddManualProposedCandidate(
    $offerId: String!
    $candidateId: String!
    $interviewDate: String!
    $interviewHour: String!
    $interviewLocation: String!
  ) {
    addManualProposedCandidate(
      offerId: $offerId
      candidateId: $candidateId
      interviewDate: $interviewDate
      interviewHour: $interviewHour
      interviewLocation: $interviewLocation
    ) {
      id
      proposedCandidate {
        id
        fullName
        email
        description
        identityDescription
        descriptionLocked
        interviewLocation
        bookedInterviewSlot
        interviewConclusion
        immersionStartDate
        immersionEndDate
      }
    }
  }
`

export const ADD_MANUAL_PROPOSED_CANDIDATE_FOR_IMMERSION = gql`
  mutation AddManualProposedCandidateForImmersion(
    $offerId: String!
    $candidateId: String!
    $immersionStartDate: String!
    $immersionEndDate: String!
    $immersionLocation: String!
  ) {
    addManualProposedCandidateForImmersion(
      offerId: $offerId
      candidateId: $candidateId
      immersionStartDate: $immersionStartDate
      immersionEndDate: $immersionEndDate
      immersionLocation: $immersionLocation
    ) {
      id
      proposedCandidate {
        id
        fullName
        email
        description
        identityDescription
        descriptionLocked
        immersionStartDate
        immersionEndDate
        immersionLocation
      }
    }
  }
`

export const SET_INTERVIEW_CONCLUSION = gql`
  mutation SetInterviewConclusion(
    $offerId: String!
    $candidateId: String!
    $conclusion: InterviewConclusion!
    $immersionStartDate: String
    $immersionEndDate: String
  ) {
    setInterviewConclusion(
      offerId: $offerId
      candidateId: $candidateId
      conclusion: $conclusion
      immersionStartDate: $immersionStartDate
      immersionEndDate: $immersionEndDate
    ) {
      id
      proposedCandidate {
        id
        fullName
        email
        description
        interviewLocation
        bookedInterviewSlot
        interviewConclusion
        immersionStartDate
        immersionEndDate
        immersionConclusion
      }
    }
  }
`

export const SET_IMMERSION_CONCLUSION = gql`
  mutation SetImmersionConclusion(
    $offerId: String!
    $candidateId: String!
    $conclusion: ImmersionConclusion!
  ) {
    setImmersionConclusion(
      offerId: $offerId
      candidateId: $candidateId
      conclusion: $conclusion
    ) {
      id
      proposedCandidate {
        id
        fullName
        email
        description
        interviewLocation
        bookedInterviewSlot
        interviewConclusion
        immersionStartDate
        immersionEndDate
        immersionConclusion
      }
    }
  }
`

export const OFFER_RESPONSE_LINKS = gql`
  query OfferResponseLinks($offerId: String!, $candidateId: String!) {
    offerResponseLinks(offerId: $offerId, candidateId: $candidateId) {
      ouiUrl
      nonUrl
    }
  }
`

export const UPDATE_OFFER = gql`
  mutation UpdateOffer($id: String!, $offer: OfferInput!) {
    updateOffer(id: $id, offer: $offer) {
      id
      status
    }
  }
`

export const UPDATE_OFFER_ACTIVE = gql`
  mutation UpdateOfferActive($id: String!, $active: Boolean) {
    updateOfferActive(id: $id, active: $active) {
      id
      isActive
    }
  }
`

export const UNMATCH_OFFER = gql`
  mutation UnmatchOffer($id: String!) {
    unmatchOffer(id: $id) {
      id
      companyName
      ageRange
      desiredTp {
        tpType
        missions
        descriptionMissions
        otherDescriptionMissions
        otherMissions
      }
      desiredSex
      drivingLicencseB
      hasVehicle
      professionalExperience
      status
      localisation
      matchedCandidate {
        id
        fullName
        age
        sex
        city
        email
        phone
        status
      }
    }
  }
`

export const REMOVE_CANDIDATE_FROM_OFFER = gql`
  mutation RemoveCandidateFromOffer($offerId: String!, $candidateId: String!) {
    removeCandidateFromOffer(offerId: $offerId, candidateId: $candidateId) {
      id
      status
      matchedCandidate {
        id
        fullName
        age
        sex
        city
        email
        phone
        status
      }
    }
  }
`

export const UPDATE_MATCHED_CANDIDATE_STATUS = gql`
  mutation UpdateMatchedCandidateStatus($offerId: String!, $candidateId: String!, $status: MatchedCandidateStatus!) {
    updateMatchedCandidateStatus(offerId: $offerId, candidateId: $candidateId, status: $status) {
      id
      matchedCandidate {
        id
        fullName
        age
        sex
        city
        email
        phone
        status
        description
        identityDescription
        descriptionLocked
        cvWebview
      }
    }
  }
`

export const DELETE_OFFER = gql`
  mutation DeleteOffer($id: String!) {
    deleteOffer(id: $id)
  }
`

export const DELETE_OFFERS_BY_NEEDS_ANALYSIS = gql`
  mutation DeleteOffersByNeedsAnalysis($needsAnalysisId: String!) {
    deleteOffersByNeedsAnalysis(needsAnalysisId: $needsAnalysisId)
  }
`

export const OFFERS_BY_NEEDS_ANALYSIS = gql`
  query OffersByNeedsAnalysis($needsAnalysisId: String!) {
    offersByNeedsAnalysis(needsAnalysisId: $needsAnalysisId) {
      id
      needsAnalysisId
      companyInfos { id name activities }
      companyName
      ageRange
      desiredTp {
        tpType
        missions
        descriptionMissions
        otherDescriptionMissions
        otherMissions
      }
      desiredSex
      drivingLicencseB
      hasVehicle
      professionalExperience
      status
      isActive
      localisation
      sector
      title
      schedule { day startHour endHour }
    }
  }
`

export const GET_CANDIDATE_MATCHED_OFFER_IDS = gql`
  query GetCandidateMatchedOfferIds($candidateId: String!) {
    candidateMatchedOfferIds(candidateId: $candidateId)
  }
`

export const GET_CANDIDATE_PLACEMENT = gql`
  query GetCandidatePlacement($candidateId: String!) {
    candidatePlacement(candidateId: $candidateId) {
      companyName
      kind
      since
      immersionEndDate
    }
  }
`

export const GET_CANDIDATE_SENT_COMPANIES = gql`
  query GetCandidateSentCompanies($candidateId: String!) {
    candidateSentCompanies(candidateId: $candidateId) {
      offerId
      companyName
      status
      title
      jobRole
      needsAnalysisId
    }
  }
`

export const GET_CANDIDATE_MATCH_PROPOSITIONS = gql`
  query GetCandidateMatchPropositions($candidateId: String!) {
    candidateMatchPropositions(candidateId: $candidateId) {
      offerId
      companyName
      status
      title
      jobRole
      needsAnalysisId
    }
  }
`

export const GET_CANDIDATE_HISTORY = gql`
  query CandidateHistory($candidateId: String!) {
    candidateHistory(candidateId: $candidateId) {
      id
      type
      description
      ownerEmail
      createdAt
    }
  }
`

export const GET_CANDIDATE_CONSENT_HISTORY = gql`
  query CandidateConsentHistory($candidateId: String!) {
    candidateConsentHistory(candidateId: $candidateId) {
      id
      consentType
      action
      consentVersion
      source
      recordedByName
      recordedAt
    }
  }
`

export const WITHDRAW_CANDIDATE_CONSENT = gql`
  mutation WithdrawCandidateConsent($id: String!, $types: [ConsentType!]!) {
    withdrawCandidateConsent(id: $id, types: $types) {
      id
      consentments { dataProcessing dataSharing aiProcessing photoProcessing consentDate consentVersion }
    }
  }
`

export const ADD_CANDIDATE_HISTORY_ENTRY = gql`
  mutation AddCandidateHistoryEntry($candidateId: String!, $description: String!) {
    addCandidateHistoryEntry(candidateId: $candidateId, description: $description) {
      id
      type
      description
      ownerEmail
      createdAt
    }
  }
`

export const DELETE_CANDIDATE_HISTORY_ENTRY = gql`
  mutation DeleteCandidateHistoryEntry($id: String!) {
    deleteCandidateHistoryEntry(id: $id)
  }
`

export const DELETE_CANDIDATE = gql`
  mutation DeleteCandidate($id: String!) {
    deleteCandidate(id: $id)
  }
`

export const CREATE_NEEDS_ANALYSIS = gql`
  mutation CreateNeedsAnalysis($input: NeedsAnalysisInput!) {
    createNeedsAnalysis(input: $input) {
      id
      status
      createdAt
    }
  }
`


export const GET_NEEDS_ANALYSES_BY_COMPANY = gql`
  query NeedsAnalysesByCompany($companyID: Int!) {
    needsAnalysesByCompany(companyID: $companyID) {
      id
      positions {
        title
      }
      positionsCount
      status
      isVisibleInMatching
      isRelanceDisabled
      createdAt
    }
  }
`

export const GET_NEEDS_ANALYSES_PAGE = gql`
  query GetNeedsAnalysesPage($first: Int, $after: String, $filter: OfferFilterInput) {
    needsAnalysesPage(first: $first, after: $after, filter: $filter) {
      edges {
        cursor
        node {
          id
          status
          isVisibleInMatching
          abStatus
          positionsCount
          createdAt
          lastActiveAt
          administrationType
          driveFolderUrl
          companyIndicator
          franceTravail
          koann
          immersionPeriod
          salerInfo {
            id
            email
          }
          companyInfos {
            name
            siret
            sector
            activities
            commune
            postalCode
            contractAddress
          }
          positions {
            jobRole
            title
            count
            localisation
            desiredTp {
              tpType
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
    }
  }
`

export const GET_OFFERS_DIRECTORY = gql`
  query GetOffersDirectory {
    offers(includeClosed: true) {
      id
      needsAnalysisId
      title
      jobRole
      status
      isActive
      localisation
      desiredTp {
        tpType
      }
      salerInfo {
        id
        email
      }
      matchedCandidate {
        id
        fullName
        status
      }
      proposedCandidate {
        id
        fullName
        status
      }
    }
  }
`

export const GET_COMPANY_HISTORY = gql`
  query CompanyHistory($companyID: Int!) {
    companyHistory(companyID: $companyID) {
      id
      updatedAt
      updatedColumn
      status
      previousStatus
      modifiedBy
      changes {
        column
        from
        to
      }
    }
  }
`

export const GET_CONTACT_LOGS = gql`
  query ContactLogs($companyID: Int!) {
    contactLogs(companyID: $companyID) {
      id
      companyID
      userID
      comment
      createdAt
    }
  }
`

export const GET_CONTACT_LOG_STATS = gql`
  query ContactLogStats {
    contactLogStats {
      total
      byUser {
        userID
        count
      }
    }
  }
`

export const CREATE_CONTACT_LOG = gql`
  mutation CreateContactLog($companyID: Int!, $comment: String!) {
    createContactLog(companyID: $companyID, comment: $comment) {
      id
      companyID
      userID
      comment
      createdAt
    }
  }
`

export const GET_NEEDS_ANALYSIS = gql`
  query NeedsAnalysis($id: ID!) {
    needsAnalysis(id: $id) {
      id
      companyInfos {
        id
        name
        ape
        idcc
        siret
        mainActivity
        opco
        referralSource
        sector
        activities
        description
        postalCode
        commune
        contractAddress
      }
      salerInfo {
        id
        email
      }
      referents {
        isSame
        legalReferents {
          name
          phone
          email
          function
        }
        recruitmentReferents {
          name
          phone
          email
          function
        }
      }
      positionsCount
      positions {
        localisation
        desiredTp {
          tpType
          missions
          descriptionMissions
          otherDescriptionMissions
          otherMissions
        }
        trainingDomain
        jobRole
        count
        title
        criteria {
          educationLevel
          drivingLicense
          hasVehicle
          experienceRequired
          trainingDomain
          ageMin
          ageMax
          desiredSex
          softSkills
          scheduleOptions { day startHour endHour }
          conditions
          additionalComments
        }
      }
      recruitmentMethod
      immersionPeriod
      trainingDays
      yousignSignatureRequestID
      status
      isVisibleInMatching
      abStatus
      isRelanceDisabled
      administrationType
      tags
      createdAt
      updatedAt
      lastActiveAt
      companyIndicator
      franceTravail
      koann
      driveFolderUrl
    }
  }
`

export const DELETE_NEEDS_ANALYSIS = gql`
  mutation DeleteNeedsAnalysis($id: ID!) {
    deleteNeedsAnalysis(id: $id)
  }
`

export const GET_FILIZ_DEGREES = gql`
  query GetFilizDegrees {
    filizDegrees {
      degreeId
      degreeTitle
      preparedTitleName
    }
  }
`

export const GET_FILIZ_CLASSES = gql`
  query GetFilizClasses($degreeId: String!) {
    filizClasses(degreeId: $degreeId) {
      classId
      className
      startDate
      endDate
    }
  }
`

export const CREATE_FILIZ_FOLDER = gql`
  mutation CreateFilizFolder(
    $candidateId: String!
    $classId: String!
    $fileManagerFirstName: String!
    $fileManagerLastName: String!
    $fileManagerEmail: String!
  ) {
    createFilizFolder(
      candidateId: $candidateId
      classId: $classId
      fileManagerFirstName: $fileManagerFirstName
      fileManagerLastName: $fileManagerLastName
      fileManagerEmail: $fileManagerEmail
    ) {
      id
      filizFolderId
    }
  }
`

export const UPDATE_NEEDS_ANALYSIS = gql`
  mutation UpdateNeedsAnalysis($id: ID!, $input: NeedsAnalysisInput!) {
    updateNeedsAnalysis(id: $id, input: $input) {
      id
      status
      updatedAt
    }
  }
`

export const MARK_NEEDS_ANALYSIS_SIGNED = gql`
  mutation MarkNeedsAnalysisSigned($id: ID!) {
    markNeedsAnalysisSigned(id: $id) {
      id
      status
    }
  }
`

export const UPDATE_NEEDS_ANALYSIS_AB_STATUS = gql`
  mutation UpdateNeedsAnalysisAbStatus($id: ID!, $abStatus: AbStatus) {
    updateNeedsAnalysisAbStatus(id: $id, abStatus: $abStatus) {
      id
      abStatus
    }
  }
`

export const UPDATE_NEEDS_ANALYSIS_INDICATOR = gql`
  mutation UpdateNeedsAnalysisIndicator($id: ID!, $indicator: CompanyIndicator) {
    updateNeedsAnalysisIndicator(id: $id, indicator: $indicator) {
      id
      companyIndicator
    }
  }
`

export const UPDATE_NEEDS_ANALYSIS_TRACKING = gql`
  mutation UpdateNeedsAnalysisTracking($id: ID!, $franceTravail: String, $koann: String) {
    updateNeedsAnalysisTracking(id: $id, franceTravail: $franceTravail, koann: $koann) {
      id
      franceTravail
      koann
    }
  }
`

export const UPDATE_NEEDS_ANALYSIS_ACTIVATION_DATE = gql`
  mutation UpdateNeedsAnalysisActivationDate($id: ID!, $lastActiveAt: String) {
    updateNeedsAnalysisActivationDate(id: $id, lastActiveAt: $lastActiveAt) {
      id
      lastActiveAt
    }
  }
`

export const SET_AB_RELANCE_DISABLED = gql`
  mutation SetAbRelanceDisabled($id: ID!, $disabled: Boolean!) {
    setAbRelanceDisabled(id: $id, disabled: $disabled) {
      id
      status
      isRelanceDisabled
    }
  }
`

export const SET_NEEDS_ANALYSIS_MATCHING_VISIBILITY = gql`
  mutation SetNeedsAnalysisMatchingVisibility($id: ID!, $visible: Boolean!) {
    setNeedsAnalysisMatchingVisibility(id: $id, visible: $visible) {
      id
      status
      isVisibleInMatching
    }
  }
`

export const GET_OFFER_HISTORY = gql`
  query OfferHistory($offerId: String!) {
    offerHistory(offerId: $offerId) {
      id
      firstName
      lastName
      text
      ownerEmail
      createdAt
    }
  }
`

export const ADD_OFFER_HISTORY_ENTRY = gql`
  mutation AddOfferHistoryEntry($offerId: String!, $text: String!) {
    addOfferHistoryEntry(offerId: $offerId, text: $text) {
      id
      firstName
      lastName
      text
      ownerEmail
      createdAt
    }
  }
`

export const DELETE_OFFER_HISTORY_ENTRY = gql`
  mutation DeleteOfferHistoryEntry($id: String!) {
    deleteOfferHistoryEntry(id: $id)
  }
`

export const NEEDS_ANALYSES_FOR_DASHBOARD = gql`
  query NeedsAnalysesForDashboard($limit: Int) {
    needsAnalysesForDashboard(limit: $limit) {
      items {
        id
        companyName
        positionsCount
        createdAt
        status
      }
      totalCount
    }
  }
`

export const GET_IMMERSING_CANDIDATES_MAP = gql`
  query GetImmersingCandidatesMap($first: Int) {
    candidatesPage(first: $first, filters: { status: IMMERSING }) {
      edges {
        node {
          id
          status
          immersionCompanyId
          immersionCompanyName
          immersionConventionNumber
          immersionSchedule { day morningStartHour morningEndHour afternoonStartHour afternoonEndHour }
          identity {
            fullName
          }
        }
      }
    }
  }
`

export const GET_SECTORS = gql`
  query GetSectors {
    sectors {
      id
      code
      label
      level
      parentId
    }
  }
`
