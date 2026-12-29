import { createContext, useContext, useMemo, type ReactNode } from "react";
import type {
  AdapterConnectionState,
  DrawerActivityStatus,
  Language,
} from "@/types";
import type { BitMascotEmotion, BitMascotState } from "@/components/BitMascot";

export const DEFAULT_LANGUAGE: Language = "en";

export const LANGUAGE_OPTIONS: Array<{ id: Language; label: string }> = [
  { id: "en", label: "English" },
  { id: "it", label: "Italiano" },
];

export const LOCALE_BY_LANGUAGE: Record<Language, string> = {
  en: "en-US",
  it: "it-IT",
};

export interface Translations {
  common: {
    cancel: string;
    delete: string;
    save: string;
    close: string;
    copy: string;
    copied: string;
    cut: string;
    paste: string;
    selectAll: string;
    rename: string;
    defaultBadge: string;
    extraBadge: string;
    agent: string;
    you: string;
    selectPlaceholder: string;
  };
  app: {
    drawerAriaLabel: string;
    mainNavAriaLabel: string;
    tabChat: string;
    tabSettings: string;
    statusFullAutoActive: string;
    statusReady: string;
    permissionBadgeTitle: string;
    pinTitle: string;
    pinnedLabel: string;
    autoCollapseLabel: string;
    collapseAriaLabel: string;
    harnessLabel: string;
    binaryNotFoundInPath: string;
    openIn: string;
    openInTitle: string;
    newChat: string;
    newTemporaryChat: string;
    newTemporaryChatTitle: string;
    temporaryChatTitle: string;
    temporaryBadge: string;
    temporaryBannerText: string;
    temporaryEmptyDescPrefix: string;
    temporarySaveBtn: string;
    temporarySaveTitle: string;
    temporaryDiscardBtn: string;
    temporaryDiscardTitle: string;
    temporaryChatSavedNotice: string;
    openHistoryAriaLabel: string;
    historyTitle: string;
    toggleSidebarAriaLabel: string;
    toggleSidebarTitle: string;
    resizeSidebarAriaLabel: string;
    resizeSidebarTitle: string;
    unreadChatsAriaLabel: string;
    copyCwdTitle: string;
    cwdCopiedNotice: string;
    changeCwdTitle: string;
    cwdPickerTitle: string;
    cwdChangedNotice: string;
    waitResponseBeforeSwitchCwd: string;
    cwdSwitchDesktopOnlyNotice: string;
    starterPrompts: Array<{ label: string; prompt: string }>;
    shortcutsHint: {
      sidebar: string;
      history: string;
      newChat: string;
      tempChat: string;
      settings: string;
      commands: string;
      files: string;
    };
    tauriNotConnectedPrefix: string;
    tauriNotConnectedSuffix: string;
    binaryNotFoundPrefix: string;
    binaryNotFoundSuffix: string;
    emptyStatePromptPrefix: string;
    scrollToBottomAriaLabel: string;
    scrollToBottomTitle: string;
    showOlderMessages: string;
    slashCommandsAriaLabel: string;
    pathSuggestionsAriaLabel: string;
    autocompleteCommandsLabel: string;
    autocompleteFilesLabel: string;
    attachmentsAriaLabel: string;
    fileRefTitle: string;
    removeAttachmentAriaLabel: string;
    replyingBarAriaLabel: string;
    replyingTo: string;
    cancelReplyAriaLabel: string;
    composerPlaceholder: string;
    composerAriaLabel: string;
    attachFileAriaLabel: string;
    attachFileTitle: string;
    screenCaptureDisableAriaLabel: string;
    screenCaptureEnableAriaLabel: string;
    screenCaptureActiveTitle: string;
    screenCaptureEnableTitle: string;
    screenCaptureEnabledNotice: string;
    screenCaptureDisabledNotice: string;
    pttStartAriaLabel: string;
    pttStartTitle: string;
    pttStopAriaLabel: string;
    pttStopTitle: string;
    pttCancelAriaLabel: string;
    pttRecordingLabel: string;
    pttTranscribingLabel: string;
    pttEmptyNotice: string;
    loadingOptions: string;
    loadingChatAriaLabel: string;
    loadingSettingsAriaLabel: string;
    selectModel: string;
    stopGenerationAriaLabel: string;
    stopGenerationTitle: string;
    sendMessageAriaLabel: string;
    sendMessageTitle: string;
    dropFilesOverlay: string;
    resizeLeftAriaLabel: string;
    resizeRightAriaLabel: string;
    resizeBottomAriaLabel: string;
    newSessionTitle: string;
    newSessionMeta: string;
    messagesCountMeta: string;
    turnCompletedFallback: string;
    attachmentsSessionTitle: string;
    loadingElaboration: string;
    loadingStartingSession: string;
    tauriNotConnectedError: string;
    waitResponseBeforeSwitchHarness: string;
    switchedHarnessNotice: string;
    configureCwdFirstNotice: string;
    setCwdForPathAttachmentNotice: string;
    fileOutsideCwdNotice: string;
    fileTooLargeInlineNotice: string;
    imagePastedNotice: string;
    opencodeRefreshFailedNotice: string;
    handoffTerminalStartedNotice: string;
    handoffIdeOpenedNotice: string;
    secretGuardTitle: string;
    secretGuardSubtitle: string;
    secretGuardRedactAndSend: string;
    secretGuardSendAnyway: string;
    secretGuardMoreCount: string;
    imageGuardTitle: string;
    imageGuardDesc: string;
    imageGuardRemoveAndSend: string;
    imageGuardSendAnyway: string;
    disconnectedBannerTitle: string;
    disconnectedBannerDesc: string;
    reconnectBtn: string;
    retryingLabel: string;
    retryingAttemptLabel: string;
    captureRegionAriaLabel: string;
    captureRegionTitle: string;
    captureRegionAttachedNotice: string;
    cwdPopoverAriaLabel: string;
    cwdPinnedGroup: string;
    cwdRecentGroup: string;
    cwdBrowseFolder: string;
    cwdPinAriaLabel: string;
    cwdUnpinAriaLabel: string;
    cwdRemoveRecentAriaLabel: string;
    cwdNoRecents: string;
    authRequiredBannerText: string;
    opencodeFallbackBannerTitle: string;
    opencodeFallbackBannerDesc: string;
    opencodeFallbackEnableBtn: string;
    opencodeFallbackRevertBtn: string;
    opencodeFallbackEnabledNotice: string;
    opencodeFallbackRevertedNotice: string;
    promptQueueTitle: string;
    promptQueueClear: string;
    promptQueueEditAriaLabel: string;
    promptQueueRemoveAriaLabel: string;
    promptQueuedNotice: string;
    queuePromptTitle: string;
    favoritePinTitle: string;
    favoriteUnpinTitle: string;
    favoriteSavedNotice: string;
    favoriteRemovedNotice: string;
    commandPaletteTitle: string;
    forkSessionLabel: string;
    forkedSessionNotice: string;
    forkUnavailableNotice: string;
    exportMarkdownLabel: string;
    copyMarkdownLabel: string;
    markdownCopiedNotice: string;
    markdownExportedNotice: string;
    snippetBadge: string;
    contextMenu: {
      replyQuote: string;
      copyLink: string;
      copySelection: string;
      copyMessage: string;
      pasteInPrompt: string;
      selectAllInMessage: string;
    };
  };
  collapsedHandle: {
    status: Record<DrawerActivityStatus, string>;
    openAriaLabel: string;
    fullscreenSuppressedTitle: string;
    hoverOrHotkeyTitle: string;
    fullAutoTitle: string;
  };
  mascot: {
    ariaLabel: string;
    loadingAriaLabel: string;
    interactAriaLabel: string;
    interactTitle: string;
    enlargeTitle: string;
    closePreviewAriaLabel: string;
    previewHint: string;
    previewFramingFull: string;
    previewFramingPortrait: string;
    previewLive: string;
    resetViewTitle: string;
    status: Record<BitMascotState, string>;
    emotion: Record<BitMascotEmotion, string>;
  };
  history: {
    title: string;
    closeAriaLabel: string;
    searchPlaceholder: string;
    searchAriaLabel: string;
    tabSaved: string;
    tabTemporary: string;
    temporaryHint: string;
    clearTemporary: string;
    clearTemporaryTitle: string;
    emptyTemporary: string;
    groupTemporary: string;
    groupPinned: string;
    groupToday: string;
    groupYesterday: string;
    groupLast7Days: string;
    groupOlder: string;
    filterAllHarnesses: string;
    filterCurrentCwd: string;
    pinChatAriaLabel: string;
    unpinChatAriaLabel: string;
    saveTempChatAriaLabel: string;
    forkChatAriaLabel: string;
    exportChatAriaLabel: string;
    favoritesLabel: string;
    removeFavoriteAriaLabel: string;
    newTitleAriaLabel: string;
    titlePlaceholder: string;
    saveTitleAriaLabel: string;
    saveTitleHint: string;
    cancelEditAriaLabel: string;
    cancelEditHint: string;
    renameAriaLabel: string;
    deleteAriaLabel: string;
    empty: string;
    showMoreChats: string;
  };
  message: {
    diffAriaLabel: string;
    showMoreDiffLines: string;
    showAllDiffLines: string;
    showFullOutput: string;
    toolStatusCompleted: string;
    toolStatusFailed: string;
    toolStatusInProgress: string;
    toolStatusPending: string;
    toolCallsSummary: string;
    toolCallsRunningSuffix: string;
    toolCallsErrorsSuffix: string;
    reasoning: string;
    jumpToQuotedTitle: string;
    contextCompacted: string;
    processingAriaLabel: string;
    permissionRequestAriaLabel: string;
    decisionApplied: string;
    allowOnce: string;
    allowAlways: string;
    denyOnce: string;
    denyAlways: string;
    streamingSuffix: string;
    copyCodeAriaLabel: string;
    copyMessageAriaLabel: string;
    replyMessageAriaLabel: string;
    copyDiffAriaLabel: string;
    copyDiffTitle: string;
    openDiffInIdeAriaLabel: string;
    openDiffInIdeTitle: string;
    attachmentsAriaLabel: string;
    openImagePreviewAriaLabel: string;
    closeImagePreviewAriaLabel: string;
    questionCardAriaLabel: string;
    questionSingleHint: string;
    questionMultiHint: string;
    questionCustomLabel: string;
    questionCustomPlaceholder: string;
    questionSubmit: string;
    questionSkip: string;
    questionSkipped: string;
    questionAnswered: string;
    callout: {
      note: string;
      tip: string;
      important: string;
      warning: string;
      caution: string;
    };
  };
  orchestrator: {
    name: string;
    roleOrchestrator: string;
    roleExecutor: string;
    phasePlanning: string;
    phaseExecuting: string;
    phaseReviewing: string;
    modeLabel: string;
    modePlan: string;
    modeBuild: string;
    configureAriaLabel: string;
    configureTitle: string;
    settingsIntro: string;
    settingsPairSummary: string;
    settingsNotConfigured: string;
    settingsConfigureButton: string;
    modalTitle: string;
    modalSubtitle: string;
    harnessLabel: string;
    modelLabel: string;
    reasoningLabel: string;
    reasoningAuto: string;
    reasoningUnsupported: string;
    modelDefault: string;
    selectHarnessPlaceholder: string;
    loadingOptions: string;
    loadingChatAriaLabel: string;
    loadingSettingsAriaLabel: string;
    refreshModelsAriaLabel: string;
    maxIterationsLabel: string;
    saveButton: string;
    cancelButton: string;
    notConfiguredNotice: string;
    savedNotice: string;
    sharedPermissionNote: string;
    planCardTitle: string;
    planCardVerification: string;
    planCardTarget: string;
    planApproveAndBuild: string;
    planReject: string;
    planStatusApproved: string;
    planStatusRejected: string;
    forkUnavailableNotice: string;
    handoffRoleNotice: string;
    loadingStartingOrchestrator: string;
    loadingExecuting: string;
    loadingReviewing: string;
  };
  handoff: {
    title: string;
    subtitleLivePrefix: string;
    subtitleLiveSuffix: string;
    subtitleNoSession: string;
    closeAriaLabel: string;
    harnessLabel: string;
    acpSessionLabel: string;
    sessionNotStarted: string;
    copyResumeCommandAriaLabel: string;
    openInIde: string;
    closeAcpAndOpenTerminal: string;
  };
  skillDelete: {
    titleAgent: string;
    titleUser: string;
    subtitlePrefix: string;
    subtitleSuffix: string;
    cancelAriaLabel: string;
    nameLabel: string;
    descriptionLabel: string;
    noDescription: string;
    deleting: string;
  };
  mascotDelete: {
    titleAgent: string;
    titleUser: string;
    subtitle: string;
    subtitleActiveFallback: string;
    cancelAriaLabel: string;
    nameLabel: string;
    descriptionLabel: string;
    noDescription: string;
    deleting: string;
  };
  mcpDelete: {
    titleAgent: string;
    titleUser: string;
    subtitle: string;
    cancelAriaLabel: string;
    idLabel: string;
    targetLabel: string;
    disabledBadge: string;
    deleting: string;
  };
  mcpSave: {
    titleAdd: string;
    titleUpdate: string;
    subtitle: string;
    cancelAriaLabel: string;
    stdioWarning: string;
    idLabel: string;
    commandLabel: string;
    argsLabel: string;
    envLabel: string;
    urlLabel: string;
    headersLabel: string;
    confirmAdd: string;
    confirmUpdate: string;
    saving: string;
  };
  security: {
    baseUrlSchemeError: string;
    anthropicNoMessagesError: string;
    anthropicMustEndV1Error: string;
  };
  palette: {
    ariaLabel: string;
    placeholder: string;
    empty: string;
    groups: {
      actions: string;
      presets: string;
      chats: string;
      directories: string;
      snippets: string;
      skills: string;
    };
  };
  settings: {
    subnavAriaLabel: string;
    sections: {
      general: string;
      harnesses: string;
      providers: string;
      mcp: string;
      skills: string;
      snippets: string;
      permissions: string;
      mascot: string;
    };
    permissions: {
      intro: string;
      advisoryTitle: string;
      advisoryDesc: string;
      rulesGroupTitle: string;
      clearAll: string;
      empty: string;
      externalWriteLabel: string;
      allowAlwaysBadge: string;
      denyAlwaysBadge: string;
      revoke: string;
    };
    snippets: {
      intro: string;
      listTitle: string;
      empty: string;
      starterBadge: string;
      addTitle: string;
      editTitle: string;
      triggerPlaceholder: string;
      titlePlaceholder: string;
      contentPlaceholder: string;
      showInStarterLabel: string;
      showInStarterDesc: string;
      addButton: string;
      updateButton: string;
      savedNotice: string;
      invalidTriggerError: string;
      titleRequiredError: string;
      contentRequiredError: string;
    };
    mascot: {
      groupTitle: string;
      groupDesc: string;
      section3dTitle: string;
      section2dTitle: string;
      badge3d: string;
      badge2d: string;
      rescan: string;
      scanning: string;
      hintTitle: string;
      hintDesc: string;
      dirLabel: string;
      activeBadge: string;
      customBadge: string;
      builtinTooltip: string;
      selectAction: string;
      editAction: string;
      deleteAction: string;
      editTitle: string;
      nameLabel: string;
      descriptionLabel: string;
      useDefaultOverlaysLabel: string;
      jsonLabel: string;
      json3dLabel: string;
      save: string;
      saving: string;
      nameRequired: string;
      invalidJson: string;
      previewLabel: string;
      previewStates: {
        idle: string;
        happy: string;
        sad: string;
        cry: string;
        surprised: string;
        confused: string;
        love: string;
        thinking: string;
        tool_call: string;
        listening: string;
        permission: string;
        full_auto: string;
        done: string;
        error: string;
      };
    };
    general: {
      subtitle: string;
      appearanceGroup: string;
      themeLabel: string;
      themeAriaLabel: string;
      themeDark: string;
      themeLight: string;
      themeSystem: string;
      languageLabel: string;
      languageAriaLabel: string;
      monoFontLabel: string;
      monoFontDesc: string;
      drawerGroup: string;
      windowModeTitle: string;
      windowModeDesc: string;
      windowModeDrawer: string;
      windowModeNative: string;
      windowModeAriaLabel: string;
      windowModeRestartHint: string;
      openOnHoverTitle: string;
      openOnHoverDesc: string;
      autoHideTitle: string;
      autoHideDesc: string;
      collapseDelayTitle: string;
      collapseDelayAriaLabel: string;
      hoverDelayTitle: string;
      hoverDelayAriaLabel: string;
      idleShutdownTitle: string;
      idleShutdownDesc: string;
      idleShutdownOff: string;
      idleShutdownMinutes: string;
      notificationsTitle: string;
      notificationsDesc: string;
      hotkeyTitle: string;
      hotkeyDesc: string;
      hotkeySaved: string;
      autostartTitle: string;
      autostartDesc: string;
      closeToTrayTitle: string;
      closeToTrayDesc: string;
      sttGroup: string;
      sttBackendTitle: string;
      sttBackendDesc: string;
      sttBackendLocal: string;
      sttBackendOpenai: string;
      sttBackendDisabled: string;
      sttWhisperBinaryTitle: string;
      sttEndpointTitle: string;
      sttModelTitle: string;
      sttLanguageTitle: string;
      sttApiKeyTitle: string;
      sttApiKeySaved: string;
      sttApiKeyPlaceholder: string;
      sttSaveKey: string;
      sttDeleteKey: string;
      sttWhisperStatusPath: string;
      sttWhisperStatusManaged: string;
      sttWhisperStatusCustom: string;
      sttWhisperStatusMissing: string;
      sttWhisperChecking: string;
      sttWhisperRefresh: string;
      sttWhisperDownloadBinary: string;
      sttWhisperReinstallBinary: string;
      sttWhisperDownloadGpuBinary: string;
      sttWhisperUseManaged: string;
      sttWhisperUsePath: string;
      sttWhisperCancel: string;
      sttWhisperModelCustomOption: string;
      sttWhisperModelCustomPathTitle: string;
      sttWhisperModelCustomPathPlaceholder: string;
      sttWhisperModelDownloaded: string;
      sttWhisperModelMissing: string;
      sttWhisperDownloadModel: string;
      sttWhisperDeleteModel: string;
      sttWhisperModelMemoryHint: string;
      sttWhisperDeviceTitle: string;
      sttWhisperDeviceCpu: string;
      sttWhisperDeviceGpu: string;
      sttWhisperDeviceCpuDesc: string;
      sttWhisperDeviceGpuDesc: string;
      sttWhisperDeviceGpuUnsupportedWarn: string;
      sttWhisperThreadsTitle: string;
      sttWhisperThreadsValue: string;
      sttWhisperThreadsDesc: string;
      sttWhisperBinaryOverrideHint: string;
      sttWhisperStageResolving: string;
      sttWhisperStageDownloading: string;
      sttWhisperStageExtracting: string;
      sttWhisperStageDone: string;
      sttWhisperStageCancelled: string;
      sessionsGroup: string;
      permissionProfileTitle: string;
      permissionProfileDesc: string;
      permissionProfileAriaLabel: string;
      defaultCwdTitle: string;
      defaultCwdPlaceholder: string;
      openInGroup: string;
      terminalTitle: string;
      terminalDesc: string;
      terminalAriaLabel: string;
      ideTitle: string;
      ideAriaLabel: string;
      applyChanges: string;
      applyingChanges: string;
      discardChanges: string;
      changesSaved: string;
      unsavedChangesHint: string;
      unsavedModalTitle: string;
      unsavedModalDesc: string;
      unsavedModalApplyAndLeave: string;
      unsavedModalDiscardAndLeave: string;
      unsavedModalStay: string;
    };
    harnesses: {
      intro: string;
      empty: string;
      disabled: string;
      notInstalled: string;
      states: Record<AdapterConnectionState, string>;
      customModelsHost: string;
      enableAriaLabel: string;
      moveUpAriaLabel: string;
      moveDownAriaLabel: string;
      moveUpTitle: string;
      moveDownTitle: string;
      binaryNotFoundTooltip: string;
      isolatedDbLabel: string;
      authLabel: string;
      authHints: Record<string, string>;
      testing: string;
      testConnection: string;
      handshakeCompleted: string;
      signInInTerminal: string;
      waitingForTerminalAuth: string;
      terminalAuthLaunched: string;
      opencodeFallbackTitle: string;
      opencodeFallbackDesc: string;
      opencodeFallbackActiveDesc: string;
      opencodeFallbackEnable: string;
      opencodeFallbackRevert: string;
      customBadge: string;
      editCustomAdapter: string;
      deleteCustomAdapter: string;
      customAdaptersGroupTitle: string;
      customAdaptersIntro: string;
      customAdapterIdPlaceholder: string;
      customAdapterNamePlaceholder: string;
      customAdapterCommandPlaceholder: string;
      customAdapterArgsPlaceholder: string;
      customAdapterEnvLabel: string;
      customAdapterResumePlaceholder: string;
      customAdapterAddButton: string;
      customAdapterUpdateButton: string;
      customAdapterSavedNotice: string;
      customAdapterDeletedNotice: string;
      customAdapterInvalidIdError: string;
      customAdapterReservedIdError: string;
      customAdapterCommandRequiredError: string;
      customAdapterNameRequiredError: string;
      customAdapterInvalidEnvLineError: string;
    };
    providers: {
      intro: string;
      groupTitle: string;
      empty: string;
      modelsCount: string;
      keySaved: string;
      noKey: string;
      refreshAriaLabel: string;
      refreshTitle: string;
      hideModelsAriaLabel: string;
      showModelsAriaLabel: string;
      collapseModelsTitle: string;
      manageModelsTitle: string;
      removeProviderAriaLabel: string;
      removeProviderTitle: string;
      filterModelsPlaceholder: string;
      filterModelsAriaLabel: string;
      enableAll: string;
      disableAll: string;
      noModelsMatch: string;
      supportsImagesTitle: string;
      injectModelAriaLabel: string;
      addGroupTitle: string;
      idPlaceholder: string;
      idAriaLabel: string;
      displayNamePlaceholder: string;
      displayNameAriaLabel: string;
      protocolAriaLabel: string;
      manualModelPlaceholder: string;
      manualModelAriaLabel: string;
      apiKeyPlaceholder: string;
      apiKeyAriaLabel: string;
      saving: string;
      saveAndImport: string;
      idInvalidError: string;
      nameRequiredError: string;
      validationFallbackError: string;
      savedWithWarning: string;
      savedAndImported: string;
      refreshedModels: string;
      testAgentic: string;
      localDiscoveryTitle: string;
      localDiscoveryDesc: string;
      scanLocalBtn: string;
      scanningLocalBtn: string;
      localOnline: string;
      localOffline: string;
      useLocalBtn: string;
      testingAgentic: string;
      testAgenticTitle: string;
    };
    mcp: {
      introPrefix: string;
      introSuffix: string;
      roomieGroupTitle: string;
      screenDesc: string;
      skillsDescPrefix: string;
      skillsDescSuffix: string;
      activeCount: string;
      manage: string;
      userGroupTitle: string;
      empty: string;
      enableAriaLabel: string;
      removeAriaLabel: string;
      removeTitle: string;
      addTitle: string;
      idPlaceholder: string;
      idAriaLabel: string;
      transportAriaLabel: string;
      transportStdio: string;
      transportHttp: string;
      commandPlaceholder: string;
      commandAriaLabel: string;
      argsPlaceholder: string;
      argsAriaLabel: string;
      envVarsLabel: string;
      envVarsAriaLabel: string;
      urlAriaLabel: string;
      headersLabel: string;
      headersAriaLabel: string;
      secretHintPrefix: string;
      secretHintSuffix: string;
      saving: string;
      addButton: string;
      idInvalidError: string;
      reservedIdError: string;
      stdioCommandRequiredError: string;
      invalidEnvLineError: string;
      httpUrlInvalidError: string;
      invalidHeaderLineError: string;
      savedNotice: string;
    };
    skills: {
      introPrefix: string;
      introMiddle: string;
      introSuffix: string;
      availableGroupTitle: string;
      detectedTitle: string;
      activeSummary: string;
      scanning: string;
      rescan: string;
      emptyPrefix: string;
      emptySuffix: string;
      builtinTooltip: string;
      enableAriaLabel: string;
      deleteAriaLabel: string;
      deleteTitle: string;
      dirsGroupTitle: string;
      defaultDirDesc: string;
      extraDirDesc: string;
      removeDirAriaLabel: string;
      removeDirTitle: string;
      addDirTitle: string;
      addDirPlaceholder: string;
      addDirAriaLabel: string;
      addDirButton: string;
      addDirRequiredError: string;
    };
  };
}

const en: Translations = {
  common: {
    cancel: "Cancel",
    delete: "Delete",
    save: "Save",
    close: "Close",
    copy: "Copy",
    copied: "Copied",
    cut: "Cut",
    paste: "Paste",
    selectAll: "Select all",
    rename: "Rename",
    defaultBadge: "Default",
    extraBadge: "extra",
    agent: "Agent",
    you: "You",
    selectPlaceholder: "Select…",
  },
  app: {
    drawerAriaLabel: "Roomie — Desktop assistant drawer",
    mainNavAriaLabel: "Main navigation",
    tabChat: "Chat",
    tabSettings: "Settings",
    statusFullAutoActive: "Full-Auto active",
    statusReady: "Ready",
    permissionBadgeTitle: "ACP v1 permission profile (click to cycle). Not an OS sandbox.",
    pinTitle: "Pin open / enable auto-collapse",
    pinnedLabel: "Pinned open",
    autoCollapseLabel: "Auto-collapse",
    collapseAriaLabel: "Collapse to top",
    harnessLabel: "Harness",
    binaryNotFoundInPath: "{command} not found in PATH",
    openIn: "Open in…",
    openInTitle: "Close ACP and open in external terminal or IDE",
    newChat: "New",
    newTemporaryChat: "Temp",
    newTemporaryChatTitle: "New temporary chat (separate history, kept while tmp folder exists — Ctrl+Shift+N)",
    temporaryChatTitle: "Temporary chat",
    temporaryBadge: "Temp",
    temporaryBannerText: "Temporary chat — separate history, kept while its tmp folder exists.",
    temporaryEmptyDescPrefix: "Temporary chat (separate history, kept while folder exists). Working directory:",
    temporarySaveBtn: "Save",
    temporarySaveTitle: "Move this conversation to regular history and keep its folder",
    temporaryDiscardBtn: "Discard",
    temporaryDiscardTitle: "Delete this temporary chat and remove its tmp folder",
    temporaryChatSavedNotice: "Temporary chat saved to history.",
    openHistoryAriaLabel: "Open chat history",
    historyTitle: "Chat history",
    toggleSidebarAriaLabel: "Toggle sidebar",
    toggleSidebarTitle: "Toggle sidebar (Ctrl+B)",
    resizeSidebarAriaLabel: "Resize sidebar",
    resizeSidebarTitle: "Drag to resize sidebar (double-click to reset)",
    unreadChatsAriaLabel: "{count} unread conversation(s)",
    copyCwdTitle: "Click to copy working directory",
    cwdCopiedNotice: "Working directory copied.",
    changeCwdTitle: "Change working directory",
    cwdPickerTitle: "Select working directory",
    cwdChangedNotice: "Working directory changed: {cwd}",
    waitResponseBeforeSwitchCwd: "Wait for the current response before changing the working directory.",
    cwdSwitchDesktopOnlyNotice: "Folder picker is only available in the desktop app.",
    starterPrompts: [
      {
        label: "Explore repo",
        prompt: "Give me a quick overview of this project's structure and key files.",
      },
      {
        label: "Debug an issue",
        prompt: "Help me investigate and fix a bug in ",
      },
      {
        label: "Draft a plan",
        prompt: "Help me plan the implementation of ",
      },
      {
        label: "Review changes",
        prompt: "Review the latest git diff and flag any risks or edge cases.",
      },
    ],
    shortcutsHint: {
      sidebar: "Sidebar",
      history: "Search",
      newChat: "New chat",
      tempChat: "Temp chat",
      settings: "Settings",
      commands: "Commands",
      files: "Files",
    },
    tauriNotConnectedPrefix: "Tauri backend not connected. Start the desktop app with",
    tauriNotConnectedSuffix: ".",
    binaryNotFoundPrefix: "Binary",
    binaryNotFoundSuffix: "not found on the system. Choose another harness on the left or check Settings.",
    emptyStatePromptPrefix: "Send a prompt to start the ACP v1 session in",
    scrollToBottomAriaLabel: "Scroll to bottom of chat",
    scrollToBottomTitle: "Scroll to bottom",
    showOlderMessages: "Show {count} older messages ({total} hidden)",
    slashCommandsAriaLabel: "Slash commands",
    pathSuggestionsAriaLabel: "@path suggestions",
    autocompleteCommandsLabel: "Commands",
    autocompleteFilesLabel: "Files",
    attachmentsAriaLabel: "Attachments",
    fileRefTitle: "Reference in cwd: {path}",
    removeAttachmentAriaLabel: "Remove {name}",
    replyingBarAriaLabel: "Replying to a message",
    replyingTo: "Replying to {author}",
    cancelReplyAriaLabel: "Cancel quote",
    composerPlaceholder: "Message roomie... (@ to mention, / for actions, Shift+Enter for newline)",
    composerAriaLabel: "Write a message to roomie",
    attachFileAriaLabel: "Attach file",
    attachFileTitle: "Attach file (or drop here)",
    screenCaptureDisableAriaLabel: "Disable screen capture for this chat",
    screenCaptureEnableAriaLabel: "Enable screen capture for this chat",
    screenCaptureActiveTitle: "Screen capture enabled for this chat (MCP capture_screen)",
    screenCaptureEnableTitle: "Allow the agent to capture the screen in this chat (opt-in)",
    screenCaptureEnabledNotice: "Screen capture enabled for this chat.",
    screenCaptureDisabledNotice: "Screen capture disabled for this chat.",
    pttStartAriaLabel: "Start voice dictation (push-to-talk)",
    pttStartTitle: "Dictate prompt (STT before send)",
    pttStopAriaLabel: "Stop recording and transcribe",
    pttStopTitle: "Stop & transcribe",
    pttCancelAriaLabel: "Cancel voice recording",
    pttRecordingLabel: "Recording…",
    pttTranscribingLabel: "Transcribing…",
    pttEmptyNotice: "No speech detected in the recording.",
    loadingOptions: "Loading options…",
    loadingChatAriaLabel: "Loading conversation…",
    loadingSettingsAriaLabel: "Loading settings…",
    selectModel: "Select model",
    stopGenerationAriaLabel: "Stop generation",
    stopGenerationTitle: "Stop generation (session/cancel)",
    sendMessageAriaLabel: "Send message",
    sendMessageTitle: "Send",
    dropFilesOverlay: "Drop files here to attach them to the ACP prompt",
    resizeLeftAriaLabel: "Resize width from left edge",
    resizeRightAriaLabel: "Resize width from right edge",
    resizeBottomAriaLabel: "Resize drawer height",
    newSessionTitle: "New session",
    newSessionMeta: "{harness} · ready",
    messagesCountMeta: "{harness} · {count} messages",
    turnCompletedFallback: "(Turn completed: {reason})",
    attachmentsSessionTitle: "Session with attachments",
    loadingElaboration: "Processing…",
    loadingStartingSession: "Starting session…",
    tauriNotConnectedError: "Tauri desktop backend not connected: start roomie with `npm run tauri dev`.",
    waitResponseBeforeSwitchHarness: "Wait for the current response to finish before switching harness.",
    switchedHarnessNotice: "Switched to {harness}: recent chat history will be forwarded on the next message.",
    configureCwdFirstNotice: "Configure a working directory (cwd) in Settings first.",
    setCwdForPathAttachmentNotice: "Set a cwd first to attach files by path.",
    fileOutsideCwdNotice: "File '{path}' is outside the active cwd ({cwd}).",
    fileTooLargeInlineNotice: "File '{name}' is outside cwd (or ambiguous) and too large to inline (max 512 KB).",
    imagePastedNotice: "Image pasted from clipboard as ACP attachment.",
    opencodeRefreshFailedNotice: "Failed to refresh OpenCode: {error}",
    handoffTerminalStartedNotice: "ACP session closed and external terminal launched.",
    handoffIdeOpenedNotice: "External IDE opened on the session cwd.",
    secretGuardTitle: "Potential secret detected ({count})",
    secretGuardSubtitle: "Review before sending to the agent. Detected tokens can be redacted locally.",
    secretGuardRedactAndSend: "Redact & send ([REDACTED])",
    secretGuardSendAnyway: "Send anyway",
    secretGuardMoreCount: "+{count} more",
    imageGuardTitle: "This model may not support images",
    imageGuardDesc: "The selected harness or model reports no image input support. You can remove the attached images before sending or send anyway.",
    imageGuardRemoveAndSend: "Remove images & send",
    imageGuardSendAnyway: "Send anyway",
    disconnectedBannerTitle: "Adapter disconnected",
    disconnectedBannerDesc: "The subprocess for {name} stopped unexpectedly. Reconnect to resume this session.",
    reconnectBtn: "Reconnect / Resume",
    retryingLabel: "Retrying…",
    retryingAttemptLabel: "Retrying ({attempt}/{max})…",
    captureRegionAriaLabel: "Capture screen region",
    captureRegionTitle: "Capture a screen area and attach it",
    captureRegionAttachedNotice: "Screen region attached.",
    cwdPopoverAriaLabel: "Working directory selector",
    cwdPinnedGroup: "Pinned",
    cwdRecentGroup: "Recent",
    cwdBrowseFolder: "Browse folder…",
    cwdPinAriaLabel: "Pin directory {path}",
    cwdUnpinAriaLabel: "Unpin directory {path}",
    cwdRemoveRecentAriaLabel: "Remove {path} from recent directories",
    cwdNoRecents: "No recent directories yet.",
    authRequiredBannerText: "{name} requires authentication before sending prompts.",
    opencodeFallbackBannerTitle: "OpenCode ignored OPENCODE_CONFIG_CONTENT",
    opencodeFallbackBannerDesc: "Missing providers: {ids}. You can enable a reversible block in opencode.json using only {env:...} placeholders (no plaintext keys).",
    opencodeFallbackEnableBtn: "Enable reversible fallback",
    opencodeFallbackRevertBtn: "Revert fallback",
    opencodeFallbackEnabledNotice: "Reversible OpenCode fallback enabled in {path}.",
    opencodeFallbackRevertedNotice: "Managed OpenCode fallback removed from opencode.json.",
    promptQueueTitle: "Queued ({count})",
    promptQueueClear: "Clear",
    promptQueueEditAriaLabel: "Edit queued prompt",
    promptQueueRemoveAriaLabel: "Remove queued prompt",
    promptQueuedNotice: "Prompt queued for the next turn.",
    queuePromptTitle: "Queue prompt (Enter)",
    favoritePinTitle: "Save current harness/model/reasoning as preset",
    favoriteUnpinTitle: "Remove current preset from favorites",
    favoriteSavedNotice: "Preset saved to favorites.",
    favoriteRemovedNotice: "Preset removed from favorites.",
    commandPaletteTitle: "Command palette (Ctrl+Shift+P)",
    forkSessionLabel: "Fork chat",
    forkedSessionNotice: "Conversation forked.",
    forkUnavailableNotice: "This harness does not support session fork yet.",
    exportMarkdownLabel: "Export Markdown",
    copyMarkdownLabel: "Copy Markdown",
    markdownCopiedNotice: "Conversation copied as Markdown.",
    markdownExportedNotice: "Conversation exported as Markdown.",
    snippetBadge: "Snippet",
    contextMenu: {
      replyQuote: "Reply quoting",
      copyLink: "Copy link",
      copySelection: "Copy selection",
      copyMessage: "Copy message",
      pasteInPrompt: "Paste into prompt",
      selectAllInMessage: "Select all in message",
    },
  },
  collapsedHandle: {
    status: {
      idle: "roomie · Hover to open",
      running: "roomie · Running",
      awaiting_approval: "roomie · Approval required",
      completed: "roomie · Response ready",
    },
    openAriaLabel: "Open roomie",
    fullscreenSuppressedTitle: "Hover open suspended (fullscreen app)",
    hoverOrHotkeyTitle: "Hover or press the shortcut to open roomie",
    fullAutoTitle: "Full-Auto mode active (not an OS sandbox)",
  },
  mascot: {
    ariaLabel: "Mascot {name} ({status})",
    loadingAriaLabel: "Loading mascot…",
    interactAriaLabel: "Click to greet {name} ({status})",
    interactTitle: "Interact with {name}",
    enlargeTitle: "Open enlarged preview of {name}",
    closePreviewAriaLabel: "Close mascot preview",
    previewHint: "Drag to rotate 360° · Scroll to zoom · Double-click to reset",
    previewFramingFull: "Full body",
    previewFramingPortrait: "Portrait",
    previewLive: "Live",
    resetViewTitle: "Reset camera view",
    status: {
      idle: "Ready",
      listening: "Listening",
      thinking: "Thinking…",
      tool_call: "Running tool",
      permission: "Needs approval",
      full_auto: "Full-Auto",
      done: "Done",
      error: "Error / Offline",
    },
    emotion: {
      happy: "Happy",
      sad: "Sad",
      cry: "Crying",
      surprised: "Surprised",
      confused: "Confused",
      love: "Affectionate",
    },
  },
  history: {
    title: "Chat history",
    closeAriaLabel: "Close history",
    searchPlaceholder: "Search chats...",
    searchAriaLabel: "Search history",
    tabSaved: "History",
    tabTemporary: "Temporary",
    temporaryHint: "Kept while folder exists in tmp",
    clearTemporary: "Clear",
    clearTemporaryTitle: "Discard all temporary chats and remove their tmp folders",
    emptyTemporary: "No temporary chats.",
    groupTemporary: "Temporary",
    groupPinned: "Pinned",
    groupToday: "Today",
    groupYesterday: "Yesterday",
    groupLast7Days: "Last 7 days",
    groupOlder: "Older",
    filterAllHarnesses: "All",
    filterCurrentCwd: "This folder",
    pinChatAriaLabel: "Pin chat {title}",
    unpinChatAriaLabel: "Unpin chat {title}",
    saveTempChatAriaLabel: "Save temporary chat {title} to history",
    forkChatAriaLabel: "Fork chat {title}",
    exportChatAriaLabel: "Export chat {title} as Markdown",
    favoritesLabel: "Presets",
    removeFavoriteAriaLabel: "Remove preset {label}",
    newTitleAriaLabel: "New conversation title",
    titlePlaceholder: "Conversation title...",
    saveTitleAriaLabel: "Save title",
    saveTitleHint: "Save (Enter)",
    cancelEditAriaLabel: "Cancel edit",
    cancelEditHint: "Cancel (Esc)",
    renameAriaLabel: "Rename {title}",
    deleteAriaLabel: "Delete {title}",
    empty: "No conversations found.",
    showMoreChats: "Show more conversations ({count} remaining)",
  },
  message: {
    diffAriaLabel: "Diff {path}",
    showMoreDiffLines: "Show +{count} lines ({remaining} remaining)",
    showAllDiffLines: "Show all",
    showFullOutput: "Show full output ({count} more chars)",
    toolStatusCompleted: "Completed",
    toolStatusFailed: "Failed",
    toolStatusInProgress: "Running",
    toolStatusPending: "Pending",
    toolCallsSummary: "Tool calls ({count})",
    toolCallsRunningSuffix: " · {count} running",
    toolCallsErrorsSuffix: " · {count} errors",
    reasoning: "Reasoning",
    jumpToQuotedTitle: "Jump to quoted message",
    contextCompacted: "Context compacted",
    processingAriaLabel: "Processing",
    permissionRequestAriaLabel: "Permission request: {title}",
    decisionApplied: "Decision applied:",
    allowOnce: "Allow",
    allowAlways: "Always allow",
    denyOnce: "Deny",
    denyAlways: "Always deny",
    streamingSuffix: " · streaming…",
    copyCodeAriaLabel: "Copy code",
    copyMessageAriaLabel: "Copy message",
    replyMessageAriaLabel: "Reply to message",
    copyDiffAriaLabel: "Copy unified diff for {path}",
    copyDiffTitle: "Copy diff",
    openDiffInIdeAriaLabel: "Open {path} in IDE",
    openDiffInIdeTitle: "Open in IDE",
    attachmentsAriaLabel: "Message attachments",
    openImagePreviewAriaLabel: "Preview image {name}",
    closeImagePreviewAriaLabel: "Close image preview",
    questionCardAriaLabel: "Agent question",
    questionSingleHint: "Single choice",
    questionMultiHint: "Multiple choice",
    questionCustomLabel: "Other (custom answer)",
    questionCustomPlaceholder: "Write a custom answer...",
    questionSubmit: "Send answer",
    questionSkip: "Skip",
    questionSkipped: "Question skipped",
    questionAnswered: "Answer sent",
    callout: {
      note: "Note",
      tip: "Tip",
      important: "Important",
      warning: "Warning",
      caution: "Caution",
    },
  },
  orchestrator: {
    name: "Orchestrator",
    roleOrchestrator: "Orchestrator",
    roleExecutor: "Executor",
    phasePlanning: "Planning",
    phaseExecuting: "Step #{iteration}",
    phaseReviewing: "Review #{iteration}",
    modeLabel: "Mode",
    modePlan: "Plan",
    modeBuild: "Build",
    configureAriaLabel: "Configure orchestrator",
    configureTitle: "Configure orchestrator and executor",
    settingsIntro:
      "Show the cross-harness Orchestrator pill alongside available harnesses to pair a planning/review model with an execution model.",
    settingsPairSummary: "Pair: {pair}",
    settingsNotConfigured: "Not configured yet — choose an orchestrator and executor harness.",
    settingsConfigureButton: "Configure",
    modalTitle: "Orchestrator configuration",
    modalSubtitle:
      "Select the harness, model, and reasoning effort for each role. Both roles share the global permission profile (Ask / Auto-Edit / Full-Auto).",
    harnessLabel: "Harness",
    modelLabel: "Model",
    reasoningLabel: "Reasoning effort",
    reasoningAuto: "Default / Auto",
    reasoningUnsupported: "This harness/model does not expose reasoning effort.",
    modelDefault: "Harness default",
    selectHarnessPlaceholder: "Select harness…",
    loadingOptions: "Loading options…",
    loadingChatAriaLabel: "Loading conversation…",
    loadingSettingsAriaLabel: "Loading settings…",
    refreshModelsAriaLabel: "Refresh models",
    maxIterationsLabel: "Max review iterations",
    saveButton: "Save",
    cancelButton: "Cancel",
    notConfiguredNotice: "Configure both Orchestrator and Executor harnesses first.",
    savedNotice: "Orchestrator configuration saved.",
    sharedPermissionNote:
      "The global permission profile (Ask / Auto-Edit / Full-Auto) applies equally to both roles.",
    planCardTitle: "Execution plan",
    planCardVerification: "Verification",
    planCardTarget: "Target executor: {target}",
    planApproveAndBuild: "Approve & Build",
    planReject: "Reject",
    planStatusApproved: "Approved",
    planStatusRejected: "Rejected",
    forkUnavailableNotice: "Fork is not available in Orchestrator mode.",
    handoffRoleNotice: "Opening the {role} ACP session for handoff.",
    loadingStartingOrchestrator: "Orchestrator planning…",
    loadingExecuting: "Executor running…",
    loadingReviewing: "Orchestrator reviewing…",
  },
  handoff: {
    title: "Open session in terminal or IDE",
    subtitleLivePrefix: "Before handoff,",
    subtitleLiveSuffix: "is sent over ACP to avoid concurrent write conflicts.",
    subtitleNoSession: "No active ACP session yet: send a message first to resume it in a terminal.",
    closeAriaLabel: "Close handoff dialog",
    harnessLabel: "Harness",
    acpSessionLabel: "ACP Session",
    sessionNotStarted: "not started yet",
    copyResumeCommandAriaLabel: "Copy resume command",
    openInIde: "Open in IDE",
    closeAcpAndOpenTerminal: "Close ACP & open Terminal",
  },
  skillDelete: {
    titleAgent: "Agent requested to delete a skill",
    titleUser: "Delete skill",
    subtitlePrefix: "The skill folder (",
    subtitleSuffix: "and any extra files) will be permanently removed.",
    cancelAriaLabel: "Cancel skill deletion",
    nameLabel: "Name",
    descriptionLabel: "Description",
    noDescription: "No description available.",
    deleting: "Deleting…",
  },
  mascotDelete: {
    titleAgent: "Agent requested to delete a mascot",
    titleUser: "Delete mascot",
    subtitle: "This custom mascot file will be permanently removed.",
    subtitleActiveFallback:
      "This mascot is currently active. Removing it will restore the default Roomie 3D mascot.",
    cancelAriaLabel: "Cancel mascot deletion",
    nameLabel: "Mascot",
    descriptionLabel: "Description",
    noDescription: "No description available.",
    deleting: "Deleting…",
  },
  mcpDelete: {
    titleAgent: "Agent requested to delete an MCP server",
    titleUser: "Delete MCP server",
    subtitle:
      "This user MCP server will be removed from config.toml and new sessions.",
    cancelAriaLabel: "Cancel MCP server deletion",
    idLabel: "Server ID",
    targetLabel: "Target",
    disabledBadge: "Disabled",
    deleting: "Deleting…",
  },
  mcpSave: {
    titleAdd: "Agent requested to add an MCP server",
    titleUpdate: "Agent requested to update an MCP server",
    subtitle:
      "Review the configuration below before saving it to config.toml and exposing it to new sessions.",
    cancelAriaLabel: "Cancel MCP server save",
    stdioWarning:
      "Warning: stdio MCP servers launch a local command with your user privileges.",
    idLabel: "Server ID",
    commandLabel: "Command",
    argsLabel: "Arguments",
    envLabel: "Environment",
    urlLabel: "URL",
    headersLabel: "Headers",
    confirmAdd: "Add server",
    confirmUpdate: "Update server",
    saving: "Saving…",
  },
  security: {
    baseUrlSchemeError: "Base URL must start with http:// or https://",
    anthropicNoMessagesError: "For Anthropic-compatible providers, base URL must not include /messages.",
    anthropicMustEndV1Error: "For Anthropic-compatible providers (@ai-sdk/anthropic), base URL must end with /v1.",
  },
  palette: {
    ariaLabel: "Command palette",
    placeholder: "Search actions, presets, chats, folders, snippets, skills…",
    empty: "No matching commands.",
    groups: {
      actions: "Actions",
      presets: "Presets",
      chats: "Chats",
      directories: "Directories",
      snippets: "Snippets",
      skills: "Skills",
    },
  },
  settings: {
    subnavAriaLabel: "Settings sections",
    sections: {
      general: "General",
      harnesses: "Agents",
      providers: "API Models",
      mcp: "MCP",
      skills: "Skills",
      snippets: "Snippets",
      permissions: "Permissions",
      mascot: "Mascot",
    },
    permissions: {
      intro: "Inspect and revoke persistent Allow Always / Deny Always rules, including external write directory allowlists.",
      advisoryTitle: "Cooperative protocol notice",
      advisoryDesc: "ACP v1 is a cooperative protocol, not an OS sandbox. Agents run with your user privileges; permission rules are advisory.",
      rulesGroupTitle: "Saved rules",
      clearAll: "Clear all",
      empty: "No saved permission rules yet.",
      externalWriteLabel: "External file write",
      allowAlwaysBadge: "Allow always",
      denyAlwaysBadge: "Deny always",
      revoke: "Revoke",
    },
    snippets: {
      intro: "Create reusable prompt templates invoked with custom / commands or shown in the empty state.",
      listTitle: "Saved snippets",
      empty: "No prompt snippets yet.",
      starterBadge: "Starter",
      addTitle: "Add snippet",
      editTitle: "Edit snippet",
      triggerPlaceholder: "/review",
      titlePlaceholder: "Title (e.g. Code Review)",
      contentPlaceholder: "Prompt template text inserted into the composer…",
      showInStarterLabel: "Show on empty state",
      showInStarterDesc: "Add this snippet as a quick-start card in new chats.",
      addButton: "Add snippet",
      updateButton: "Update snippet",
      savedNotice: "Snippet saved.",
      invalidTriggerError: "Trigger must contain only letters, numbers, '-' or '_'.",
      titleRequiredError: "Enter a snippet title.",
      contentRequiredError: "Enter snippet template content.",
    },
    mascot: {
      groupTitle: "Available mascots",
      groupDesc: "Select the mascot shown in the drawer header, side panel, and empty state.",
      section3dTitle: "3D Mascots",
      section2dTitle: "2D Mascots (Pixel-Art)",
      badge3d: "3D",
      badge2d: "2D",
      rescan: "Rescan",
      scanning: "Scanning…",
      hintTitle: "Create 2D & 3D mascot bundles with the agent",
      hintDesc:
        "Roomie (3D) and Bit (2D) are both built in. Ask the agent in chat (using the built-in mascot-designer skill) to switch mascots, clone Bit as a 2D variant, or build a brand-new 2D or 3D mascot bundle with animations for every roomie emotion and state.",
      dirLabel: "Custom mascots folder",
      activeBadge: "Active",
      customBadge: "Custom",
      builtinTooltip: "Default built-in mascot (read-only, cannot be edited or deleted).",
      selectAction: "Use",
      editAction: "Edit",
      deleteAction: "Delete",
      editTitle: "Edit custom mascot",
      nameLabel: "Name",
      descriptionLabel: "Description",
      useDefaultOverlaysLabel: "Keep default status overlays (thinking, permission, sparkles).",
      jsonLabel: "Pixel-art bundle JSON (gridSize, body, front, eyes, animations)",
      json3dLabel: "3D bundle manifest JSON (model3d, animations3d)",
      save: "Save",
      saving: "Saving…",
      nameRequired: "Name cannot be empty.",
      invalidJson: "Invalid mascot JSON definition.",
      previewLabel: "Preview",
      previewStates: {
        idle: "Idle",
        happy: "Happy",
        sad: "Sad",
        cry: "Cry",
        surprised: "Surprised",
        confused: "Confused",
        love: "Love",
        thinking: "Thinking",
        tool_call: "Tool",
        listening: "Listening",
        permission: "Permission",
        full_auto: "Full-Auto",
        done: "Done",
        error: "Error",
      },
    },
    general: {
      subtitle: "Customize appearance, drawer behavior, sessions, shortcuts, and dictation.",
      appearanceGroup: "Appearance",
      themeLabel: "Theme",
      themeAriaLabel: "Interface theme",
      themeDark: "Dark",
      themeLight: "Light",
      themeSystem: "System",
      languageLabel: "Language",
      languageAriaLabel: "Interface language",
      monoFontLabel: "Monospace font",
      monoFontDesc: "Used for code blocks, diffs, and shell output",
      drawerGroup: "Drawer",
      windowModeTitle: "Window mode",
      windowModeDesc: "Choose between top-edge anchored drawer or a normal system-decorated window.",
      windowModeDrawer: "Anchored drawer",
      windowModeNative: "Native window",
      windowModeAriaLabel: "Window mode",
      windowModeRestartHint: "Switching mode reopens the roomie window.",
      openOnHoverTitle: "Open on hover",
      openOnHoverDesc: "When disabled, open the drawer by clicking the handle or using the hotkey.",
      autoHideTitle: "Auto-collapse",
      autoHideDesc: "Hides the drawer when the pointer leaves.",
      collapseDelayTitle: "Collapse delay",
      collapseDelayAriaLabel: "Collapse delay (milliseconds)",
      hoverDelayTitle: "Hover open delay",
      hoverDelayAriaLabel: "Hover open delay (milliseconds)",
      idleShutdownTitle: "Idle adapter shutdown",
      idleShutdownDesc: "Stop inactive ACP subprocesses after a timeout to save memory.",
      idleShutdownOff: "Disabled",
      idleShutdownMinutes: "{mins} min",
      notificationsTitle: "System notifications",
      notificationsDesc: "Only when the drawer is collapsed or unfocused.",
      hotkeyTitle: "Global hotkey",
      hotkeyDesc: "System shortcut to toggle the drawer (e.g. Ctrl+Alt+Space).",
      hotkeySaved: "Global hotkey updated.",
      autostartTitle: "Launch at login",
      autostartDesc: "Start silently collapsed on the top edge when you sign in.",
      closeToTrayTitle: "Keep in system tray on close",
      closeToTrayDesc: "In native window mode, closing the window hides roomie to the tray instead of quitting.",
      sttGroup: "Voice input (STT)",
      sttBackendTitle: "Transcription backend",
      sttBackendDesc: "Audio is transcribed inside roomie before sending the prompt.",
      sttBackendLocal: "Local Whisper",
      sttBackendOpenai: "OpenAI-compatible API",
      sttBackendDisabled: "Disabled",
      sttWhisperBinaryTitle: "Whisper CLI binary",
      sttEndpointTitle: "STT API endpoint",
      sttModelTitle: "Model",
      sttLanguageTitle: "Language (or auto)",
      sttApiKeyTitle: "API key (OS keyring)",
      sttApiKeySaved: "Saved in keyring",
      sttApiKeyPlaceholder: "sk-...",
      sttSaveKey: "Save key",
      sttDeleteKey: "Remove key",
      sttWhisperStatusPath: "Found in PATH",
      sttWhisperStatusManaged: "Installed by roomie",
      sttWhisperStatusCustom: "Custom binary",
      sttWhisperStatusMissing: "Not found",
      sttWhisperChecking: "Checking…",
      sttWhisperRefresh: "Recheck",
      sttWhisperDownloadBinary: "Download whisper.cpp",
      sttWhisperReinstallBinary: "Update binary",
      sttWhisperDownloadGpuBinary: "Download GPU (CUDA)",
      sttWhisperUseManaged: "Use downloaded",
      sttWhisperUsePath: "Use PATH",
      sttWhisperCancel: "Cancel",
      sttWhisperModelCustomOption: "Custom file (.bin)…",
      sttWhisperModelCustomPathTitle: "Custom GGML model path",
      sttWhisperModelCustomPathPlaceholder: "/path/to/ggml-model.bin",
      sttWhisperModelDownloaded: "Downloaded",
      sttWhisperModelMissing: "Not downloaded",
      sttWhisperDownloadModel: "Download model",
      sttWhisperDeleteModel: "Delete model",
      sttWhisperModelMemoryHint: "Estimated footprint: ~{mb} MB",
      sttWhisperDeviceTitle: "Model memory / device",
      sttWhisperDeviceCpu: "RAM (CPU)",
      sttWhisperDeviceGpu: "VRAM (GPU)",
      sttWhisperDeviceCpuDesc: "Loads the model in system RAM and passes -ng to force CPU execution.",
      sttWhisperDeviceGpuDesc: "Uses GPU/VRAM acceleration when supported by your whisper.cpp build.",
      sttWhisperDeviceGpuUnsupportedWarn: "The current whisper.cpp build looks CPU-only (no GPU backend detected). Transcription may fall back to CPU.",
      sttWhisperThreadsTitle: "CPU threads",
      sttWhisperThreadsValue: "{count} threads",
      sttWhisperThreadsDesc: "Logical cores detected: {max}. Passed to whisper-cli with -t.",
      sttWhisperBinaryOverrideHint: "Leave whisper-cli for automatic PATH / managed detection.",
      sttWhisperStageResolving: "Finding latest whisper.cpp release…",
      sttWhisperStageDownloading: "Downloading…",
      sttWhisperStageExtracting: "Extracting archive…",
      sttWhisperStageDone: "Completed",
      sttWhisperStageCancelled: "Download cancelled",
      sessionsGroup: "Sessions",
      permissionProfileTitle: "Default permission profile",
      permissionProfileDesc: "ACP v1 is a cooperative protocol, not an operating system sandbox.",
      permissionProfileAriaLabel: "Permission profile",
      defaultCwdTitle: "Default working directory",
      defaultCwdPlaceholder: "/home/user/project",
      openInGroup: "Open in…",
      terminalTitle: "Terminal",
      terminalDesc: "Leave empty for automatic detection.",
      terminalAriaLabel: "External terminal command",
      ideTitle: "IDE",
      ideAriaLabel: "External IDE command",
      applyChanges: "Apply",
      applyingChanges: "Applying…",
      discardChanges: "Discard",
      changesSaved: "Settings applied.",
      unsavedChangesHint: "You have unapplied changes.",
      unsavedModalTitle: "Unapplied changes",
      unsavedModalDesc: "You changed general settings without applying them. Apply before leaving?",
      unsavedModalApplyAndLeave: "Apply",
      unsavedModalDiscardAndLeave: "Discard",
      unsavedModalStay: "Stay",
    },
    harnesses: {
      intro: "ACP v1 harnesses in priority order. Available actions depend on the capabilities advertised by each agent.",
      empty: "No ACP harnesses loaded yet. Start the desktop app via Tauri to detect installed harnesses.",
      disabled: "Disabled",
      notInstalled: "Not installed",
      states: {
        stopped: "Idle",
        starting: "Starting…",
        connected: "Connected",
        auth_required: "Login required",
        disconnected: "Disconnected",
        error: "Error",
      },
      customModelsHost: "Custom models host",
      enableAriaLabel: "Enable {name}",
      moveUpAriaLabel: "Move {name} up",
      moveDownAriaLabel: "Move {name} down",
      moveUpTitle: "Move up",
      moveDownTitle: "Move down",
      binaryNotFoundTooltip: "Binary not found in PATH",
      isolatedDbLabel: "Isolated DB:",
      authLabel: "Auth:",
      authHints: {
        opencode: "opencode-login or custom API provider from the roomie keyring",
        agy: "agy acp --login (Google OAuth, Gemini API key, or Agent Platform)",
        codex: "Native `codex` login or OpenAI API key configured in Codex",
        claude_code: "Native `claude` login or Anthropic API key",
      },
      testing: "Testing…",
      testConnection: "Test connection",
      handshakeCompleted: "Initialize handshake completed.",
      signInInTerminal: "Sign in in terminal",
      waitingForTerminalAuth: "Waiting for sign-in in terminal… rechecking automatically.",
      terminalAuthLaunched: "Terminal opened with: {command}",
      opencodeFallbackTitle: "OPENCODE_CONFIG_CONTENT fallback",
      opencodeFallbackDesc: "Writes only {env:...} placeholders (never plaintext API keys) to your global opencode.json and can be reverted anytime.",
      opencodeFallbackActiveDesc: "Active fallback in {path} (managed: {ids}).",
      opencodeFallbackEnable: "Enable reversible fallback",
      opencodeFallbackRevert: "Revert fallback",
      customBadge: "Custom",
      editCustomAdapter: "Edit adapter",
      deleteCustomAdapter: "Delete adapter",
      customAdaptersGroupTitle: "Custom ACP v1 Adapters",
      customAdaptersIntro: "Add or edit generic ACP v1 stdio adapters without restarting roomie or editing config.toml manually.",
      customAdapterIdPlaceholder: "id (e.g. my-agent)",
      customAdapterNamePlaceholder: "Display name",
      customAdapterCommandPlaceholder: "Command (e.g. my-agent-acp)",
      customAdapterArgsPlaceholder: "Arguments (e.g. --stdio)",
      customAdapterEnvLabel: "Optional environment variables (KEY=VALUE, use {env:VAR_NAME} for secrets)",
      customAdapterResumePlaceholder: "Optional resume template (e.g. my-agent --session {sessionId})",
      customAdapterAddButton: "Add custom adapter",
      customAdapterUpdateButton: "Update adapter",
      customAdapterSavedNotice: "Custom adapter '{id}' saved and reloaded.",
      customAdapterDeletedNotice: "Custom adapter '{id}' deleted.",
      customAdapterInvalidIdError: "Adapter ID: use only letters, numbers, '-' or '_'.",
      customAdapterReservedIdError: "That ID is reserved for a built-in harness.",
      customAdapterCommandRequiredError: "Enter a command for the custom adapter.",
      customAdapterNameRequiredError: "Enter a display name for the custom adapter.",
      customAdapterInvalidEnvLineError: "Invalid env line: '{line}'. Use KEY=VALUE format.",
    },
    providers: {
      intro: "Remote providers injected automatically into OpenCode. API keys stay in the OS keyring and are never written to disk.",
      groupTitle: "Remote Providers",
      empty: "No remote providers configured.",
      modelsCount: "{enabled}/{total} models",
      keySaved: "Key saved",
      noKey: "No key",
      refreshAriaLabel: "Refresh models for {name}",
      refreshTitle: "Refresh models from /models",
      hideModelsAriaLabel: "Hide models for {name}",
      showModelsAriaLabel: "Show models for {name}",
      collapseModelsTitle: "Collapse models",
      manageModelsTitle: "Manage models",
      removeProviderAriaLabel: "Remove provider {name}",
      removeProviderTitle: "Remove provider",
      filterModelsPlaceholder: "Filter models…",
      filterModelsAriaLabel: "Filter models for {name}",
      enableAll: "Enable all",
      disableAll: "Disable all",
      noModelsMatch: "No models match the filter.",
      supportsImagesTitle: "Supports images",
      injectModelAriaLabel: "Inject model {id} into OpenCode",
      addGroupTitle: "Add Remote Provider",
      idPlaceholder: "id (e.g. openrouter)",
      idAriaLabel: "Provider ID",
      displayNamePlaceholder: "Display name",
      displayNameAriaLabel: "Display name",
      protocolAriaLabel: "Provider protocol",
      manualModelPlaceholder: "Manual model ID (fallback if /models is missing)",
      manualModelAriaLabel: "Manual model ID",
      apiKeyPlaceholder: "API key",
      apiKeyAriaLabel: "API key",
      saving: "Importing models…",
      saveAndImport: "Save & import models",
      idInvalidError: "Provider ID: use only letters, numbers, '-' or '_'.",
      nameRequiredError: "Enter a display name for the provider.",
      validationFallbackError: "Provider validation error.",
      savedWithWarning: "Provider '{id}' saved ({envHint}). {warning}",
      savedAndImported: "Provider '{id}' saved: {count} models imported from /models and injected into OpenCode ({envHint}).",
      refreshedModels: "Provider '{id}' updated: {count} models available from /models.",
      testAgentic: "Test agentic",
      localDiscoveryTitle: "Local servers",
      localDiscoveryDesc: "Probe common local OpenAI-compatible endpoints (Ollama, LM Studio, Strata).",
      scanLocalBtn: "Scan local servers",
      scanningLocalBtn: "Scanning…",
      localOnline: "Online",
      localOffline: "Offline",
      useLocalBtn: "Use",
      testingAgentic: "Testing…",
      testAgenticTitle: "Run a read-only smoke test for tool calling",
    },
    mcp: {
      introPrefix: "Model Context Protocol servers exposed to ACP v1 sessions and OpenCode. Default servers are managed by roomie; user servers are saved in",
      introSuffix: ".",
      roomieGroupTitle: "Roomie MCP",
      screenDesc: "Local loopback bridge that captures the screen while excluding the roomie window. Protected by an ephemeral token and opt-in per chat from the composer toolbar.",
      skillsDescPrefix: "Exposes Agent Skills (",
      skillsDescSuffix: ") on demand to ACP v1 agents and OpenCode.",
      activeCount: "{enabled}/{total} active",
      manage: "Manage",
      userGroupTitle: "User MCP",
      empty: "No user MCP servers configured.",
      enableAriaLabel: "Enable MCP server {id}",
      removeAriaLabel: "Remove MCP server {id}",
      removeTitle: "Remove MCP server",
      addTitle: "Add MCP server",
      idPlaceholder: "id (e.g. filesystem)",
      idAriaLabel: "MCP server ID",
      transportAriaLabel: "MCP server transport",
      transportStdio: "stdio (local)",
      transportHttp: "HTTP (remote / loopback)",
      commandPlaceholder: "Command (e.g. npx or uvx)",
      commandAriaLabel: "MCP server command",
      argsPlaceholder: "Arguments (e.g. -y @modelcontextprotocol/server-filesystem /tmp)",
      argsAriaLabel: "MCP server arguments",
      envVarsLabel: "Optional environment variables (KEY=VALUE, one per line)",
      envVarsAriaLabel: "MCP environment variables",
      urlAriaLabel: "MCP server URL",
      headersLabel: "Optional HTTP headers (Name: Value, one per line)",
      headersAriaLabel: "MCP HTTP headers",
      secretHintPrefix: "For tokens or API keys, use",
      secretHintSuffix: "references instead of saving plaintext secrets.",
      saving: "Saving…",
      addButton: "Add MCP server",
      idInvalidError: "MCP server ID: use only letters, numbers, '-' or '_'.",
      reservedIdError: "ID 'roomie-screen' is reserved for Roomie MCP.",
      stdioCommandRequiredError: "Enter a command for the stdio MCP server.",
      invalidEnvLineError: "Invalid env line: '{line}'. Use KEY=VALUE format.",
      httpUrlInvalidError: "HTTP MCP server URL must start with http:// or https://.",
      invalidHeaderLineError: "Invalid header: '{line}'. Use Name: Value format.",
      savedNotice: "MCP server '{id}' saved. New sessions will receive it automatically.",
    },
    skills: {
      introPrefix: "Agent Skills (",
      introMiddle: ") exposed on demand to ACP v1 agents and OpenCode via the built-in",
      introSuffix: "MCP server. Built-in roomie skills are read-only.",
      availableGroupTitle: "Available skills",
      detectedTitle: "Detected skills",
      activeSummary: "{enabled}/{total} active across configured folders.",
      scanning: "Scanning…",
      rescan: "Rescan",
      emptyPrefix: "No skills found. Add folders containing",
      emptySuffix: "to the default directory or add an extra path below.",
      builtinTooltip: "Built-in roomie skill (read-only)",
      enableAriaLabel: "Enable skill {name}",
      deleteAriaLabel: "Delete skill {name}",
      deleteTitle: "Delete skill",
      dirsGroupTitle: "Skills folders",
      defaultDirDesc: "Default folder for user skills created or updated by agents.",
      extraDirDesc: "Extra folder",
      removeDirAriaLabel: "Remove skills folder {dir}",
      removeDirTitle: "Remove folder",
      addDirTitle: "Add extra folder",
      addDirPlaceholder: "/absolute/path/to/skills-folder",
      addDirAriaLabel: "Add skills folder",
      addDirButton: "Add folder",
      addDirRequiredError: "Enter the absolute path to a skills folder.",
    },
  },
};

const it: Translations = {
  common: {
    cancel: "Annulla",
    delete: "Elimina",
    save: "Salva",
    close: "Chiudi",
    copy: "Copia",
    copied: "Copiato",
    cut: "Taglia",
    paste: "Incolla",
    selectAll: "Seleziona tutto",
    rename: "Rinomina",
    defaultBadge: "Predefinita",
    extraBadge: "extra",
    agent: "Agente",
    you: "Tu",
    selectPlaceholder: "Seleziona…",
  },
  app: {
    drawerAriaLabel: "Roomie — Drawer assistente desktop",
    mainNavAriaLabel: "Navigazione principale",
    tabChat: "Chat",
    tabSettings: "Impostazioni",
    statusFullAutoActive: "Full-Auto attivo",
    statusReady: "Pronto",
    permissionBadgeTitle: "Profilo permessi ACP v1 (clicca per cambiare). Non è una sandbox OS.",
    pinTitle: "Blocca aperto / attiva auto-collasso",
    pinnedLabel: "Bloccato aperto",
    autoCollapseLabel: "Auto-collasso",
    collapseAriaLabel: "Collassa verso l'alto",
    harnessLabel: "Harness",
    binaryNotFoundInPath: "{command} non trovato nel PATH",
    openIn: "Apri in…",
    openInTitle: "Chiudi ACP e apri in terminale o IDE esterno",
    newChat: "Nuova",
    newTemporaryChat: "Temp",
    newTemporaryChatTitle: "Nuova chat temporanea (cronologia separata, resta finché la cartella è in tmp — Ctrl+Shift+N)",
    temporaryChatTitle: "Chat temporanea",
    temporaryBadge: "Temp",
    temporaryBannerText: "Chat temporanea — cronologia separata, resta finché la cartella è in tmp.",
    temporaryEmptyDescPrefix: "Chat temporanea (cronologia separata, resta finché la cartella esiste). Working directory:",
    temporarySaveBtn: "Salva",
    temporarySaveTitle: "Sposta questa conversazione nella cronologia normale e conserva la cartella",
    temporaryDiscardBtn: "Elimina",
    temporaryDiscardTitle: "Elimina la chat temporanea e rimuovi la cartella in tmp",
    temporaryChatSavedNotice: "Chat temporanea salvata in cronologia.",
    openHistoryAriaLabel: "Apri cronologia chat",
    historyTitle: "Cronologia chat",
    toggleSidebarAriaLabel: "Mostra/nascondi barra laterale",
    toggleSidebarTitle: "Mostra/nascondi barra laterale (Ctrl+B)",
    resizeSidebarAriaLabel: "Ridimensiona barra laterale",
    resizeSidebarTitle: "Trascina per ridimensionare la barra laterale (doppio clic per ripristinare)",
    unreadChatsAriaLabel: "{count} conversazioni non lette",
    copyCwdTitle: "Clicca per copiare la cartella di lavoro",
    cwdCopiedNotice: "Cartella di lavoro copiata.",
    changeCwdTitle: "Cambia cartella di lavoro",
    cwdPickerTitle: "Seleziona cartella di lavoro",
    cwdChangedNotice: "Cartella di lavoro cambiata: {cwd}",
    waitResponseBeforeSwitchCwd: "Attendi la fine della risposta prima di cambiare la cartella di lavoro.",
    cwdSwitchDesktopOnlyNotice: "Il selettore cartelle è disponibile solo nell'app desktop.",
    starterPrompts: [
      {
        label: "Esplora repo",
        prompt: "Dammi una panoramica rapida della struttura e dei file principali di questo progetto.",
      },
      {
        label: "Debug problema",
        prompt: "Aiutami a indagare e risolvere un bug in ",
      },
      {
        label: "Stendi un piano",
        prompt: "Aiutami a pianificare l'implementazione di ",
      },
      {
        label: "Revisiona modifiche",
        prompt: "Revisiona l'ultimo git diff e segnala eventuali rischi o edge case.",
      },
    ],
    shortcutsHint: {
      sidebar: "Barra laterale",
      history: "Cerca",
      newChat: "Nuova chat",
      tempChat: "Chat temp",
      settings: "Impostazioni",
      commands: "Comandi",
      files: "File",
    },
    tauriNotConnectedPrefix: "Backend Tauri non connesso. Avvia l'app desktop con",
    tauriNotConnectedSuffix: ".",
    binaryNotFoundPrefix: "Binario",
    binaryNotFoundSuffix: "non trovato nel sistema. Scegli un altro harness a sinistra o verifica le Impostazioni.",
    emptyStatePromptPrefix: "Invia un prompt per avviare la sessione ACP v1 in",
    scrollToBottomAriaLabel: "Torna alla fine della chat",
    scrollToBottomTitle: "Torna alla fine",
    showOlderMessages: "Mostra {count} messaggi precedenti ({total} nascosti)",
    slashCommandsAriaLabel: "Comandi slash",
    pathSuggestionsAriaLabel: "Suggerimenti @path",
    autocompleteCommandsLabel: "Comandi",
    autocompleteFilesLabel: "File",
    attachmentsAriaLabel: "Allegati",
    fileRefTitle: "Riferimento in cwd: {path}",
    removeAttachmentAriaLabel: "Rimuovi {name}",
    replyingBarAriaLabel: "In risposta a un messaggio",
    replyingTo: "In risposta a {author}",
    cancelReplyAriaLabel: "Annulla citazione",
    composerPlaceholder: "Scrivi a roomie... (@ per citare, / per azioni, Shift+Invio a capo)",
    composerAriaLabel: "Scrivi un messaggio a roomie",
    attachFileAriaLabel: "Allega file",
    attachFileTitle: "Allega file (o trascina qui)",
    screenCaptureDisableAriaLabel: "Disattiva cattura schermo per questa chat",
    screenCaptureEnableAriaLabel: "Attiva cattura schermo per questa chat",
    screenCaptureActiveTitle: "Cattura schermo attiva per questa chat (MCP capture_screen)",
    screenCaptureEnableTitle: "Consenti all'agente di catturare lo schermo in questa chat (opt-in)",
    screenCaptureEnabledNotice: "Cattura schermo abilitata per questa chat.",
    screenCaptureDisabledNotice: "Cattura schermo disabilitata per questa chat.",
    pttStartAriaLabel: "Avvia dettatura vocale (push-to-talk)",
    pttStartTitle: "Detta prompt (STT prima dell'invio)",
    pttStopAriaLabel: "Ferma registrazione e trascrivi",
    pttStopTitle: "Ferma e trascrivi",
    pttCancelAriaLabel: "Annulla registrazione vocale",
    pttRecordingLabel: "Registrazione…",
    pttTranscribingLabel: "Trascrizione…",
    pttEmptyNotice: "Nessun parlato rilevato nella registrazione.",
    loadingOptions: "Caricamento opzioni…",
    loadingChatAriaLabel: "Caricamento conversazione…",
    loadingSettingsAriaLabel: "Caricamento impostazioni…",
    selectModel: "Seleziona modello",
    stopGenerationAriaLabel: "Interrompi generazione",
    stopGenerationTitle: "Interrompi generazione (session/cancel)",
    sendMessageAriaLabel: "Invia messaggio",
    sendMessageTitle: "Invia",
    dropFilesOverlay: "Rilascia qui i file per allegarli al prompt ACP",
    resizeLeftAriaLabel: "Ridimensiona larghezza dal bordo sinistro",
    resizeRightAriaLabel: "Ridimensiona larghezza dal bordo destro",
    resizeBottomAriaLabel: "Ridimensiona altezza del drawer",
    newSessionTitle: "Nuova sessione",
    newSessionMeta: "{harness} · pronta",
    messagesCountMeta: "{harness} · {count} messaggi",
    turnCompletedFallback: "(Turno completato: {reason})",
    attachmentsSessionTitle: "Sessione con allegati",
    loadingElaboration: "Elaborazione…",
    loadingStartingSession: "Avvio sessione…",
    tauriNotConnectedError: "Backend desktop Tauri non connesso: avvia roomie con `npm run tauri dev`.",
    waitResponseBeforeSwitchHarness: "Attendi il termine della risposta prima di cambiare harness.",
    switchedHarnessNotice: "Passato a {harness}: al prossimo invio verrà passato lo storico della chat.",
    configureCwdFirstNotice: "Configura prima una working directory (cwd) nelle Impostazioni.",
    setCwdForPathAttachmentNotice: "Imposta prima una cwd per allegare file per percorso.",
    fileOutsideCwdNotice: "Il file '{path}' è fuori dalla cwd attiva ({cwd}).",
    fileTooLargeInlineNotice: "File '{name}' fuori dalla cwd (o ambiguo) e troppo grande inline (max 512 KB).",
    imagePastedNotice: "Immagine incollata dalla clipboard come allegato ACP.",
    opencodeRefreshFailedNotice: "Impossibile aggiornare OpenCode: {error}",
    handoffTerminalStartedNotice: "Sessione ACP chiusa e terminale esterno avviato.",
    handoffIdeOpenedNotice: "IDE esterno aperto sulla cwd della sessione.",
    secretGuardTitle: "Possibile segreto rilevato ({count})",
    secretGuardSubtitle: "Controlla prima di inviare all'agente. I token rilevati possono essere oscurati localmente.",
    secretGuardRedactAndSend: "Oscura e invia ([REDACTED])",
    secretGuardSendAnyway: "Invia comunque",
    secretGuardMoreCount: "+{count} altri",
    imageGuardTitle: "Questo modello potrebbe non supportare le immagini",
    imageGuardDesc: "L'harness o il modello selezionato non dichiara supporto per input immagine. Puoi rimuovere le immagini allegate prima dell'invio o inviare comunque.",
    imageGuardRemoveAndSend: "Rimuovi immagini e invia",
    imageGuardSendAnyway: "Invia comunque",
    disconnectedBannerTitle: "Adapter disconnesso",
    disconnectedBannerDesc: "Il processo per {name} si è interrotto in modo imprevisto. Riconnetti per riprendere questa sessione.",
    reconnectBtn: "Riconnetti / Riprendi",
    retryingLabel: "Nuovo tentativo…",
    retryingAttemptLabel: "Nuovo tentativo ({attempt}/{max})…",
    captureRegionAriaLabel: "Cattura area schermo",
    captureRegionTitle: "Cattura una regione dello schermo e allegala",
    captureRegionAttachedNotice: "Area dello schermo allegata.",
    cwdPopoverAriaLabel: "Selettore directory di lavoro",
    cwdPinnedGroup: "Fissate",
    cwdRecentGroup: "Recenti",
    cwdBrowseFolder: "Sfoglia cartella…",
    cwdPinAriaLabel: "Fissa directory {path}",
    cwdUnpinAriaLabel: "Rimuovi pin da {path}",
    cwdRemoveRecentAriaLabel: "Rimuovi {path} dalle recenti",
    cwdNoRecents: "Nessuna directory recente.",
    authRequiredBannerText: "{name} richiede l'autenticazione prima di inviare prompt.",
    opencodeFallbackBannerTitle: "OpenCode ha ignorato OPENCODE_CONFIG_CONTENT",
    opencodeFallbackBannerDesc: "Provider mancanti: {ids}. Puoi abilitare un blocco reversibile in opencode.json con soli placeholder {env:...} (nessuna API key in chiaro).",
    opencodeFallbackEnableBtn: "Abilita fallback reversibile",
    opencodeFallbackRevertBtn: "Ripristina fallback",
    opencodeFallbackEnabledNotice: "Fallback reversibile OpenCode attivato in {path}.",
    opencodeFallbackRevertedNotice: "Fallback gestito OpenCode rimosso da opencode.json.",
    promptQueueTitle: "In coda ({count})",
    promptQueueClear: "Svuota",
    promptQueueEditAriaLabel: "Modifica messaggio in coda",
    promptQueueRemoveAriaLabel: "Rimuovi messaggio in coda",
    promptQueuedNotice: "Messaggio accodato per il prossimo turno.",
    queuePromptTitle: "Accoda messaggio (Invio)",
    favoritePinTitle: "Salva combinazione harness/modello/reasoning nei preferiti",
    favoriteUnpinTitle: "Rimuovi preset dai preferiti",
    favoriteSavedNotice: "Preset salvato nei preferiti.",
    favoriteRemovedNotice: "Preset rimosso dai preferiti.",
    commandPaletteTitle: "Command palette (Ctrl+Shift+P)",
    forkSessionLabel: "Fork chat",
    forkedSessionNotice: "Conversazione diramata.",
    forkUnavailableNotice: "Questo harness non supporta ancora session/fork.",
    exportMarkdownLabel: "Esporta Markdown",
    copyMarkdownLabel: "Copia Markdown",
    markdownCopiedNotice: "Conversazione copiata in Markdown.",
    markdownExportedNotice: "Conversazione esportata in Markdown.",
    snippetBadge: "Snippet",
    contextMenu: {
      replyQuote: "Rispondi citando",
      copyLink: "Copia link",
      copySelection: "Copia selezione",
      copyMessage: "Copia messaggio",
      pasteInPrompt: "Incolla nel prompt",
      selectAllInMessage: "Seleziona tutto nel messaggio",
    },
  },
  collapsedHandle: {
    status: {
      idle: "roomie · Passa il mouse per aprire",
      running: "roomie · Esecuzione in corso",
      awaiting_approval: "roomie · In attesa di conferma",
      completed: "roomie · Risultato pronto",
    },
    openAriaLabel: "Apri roomie",
    fullscreenSuppressedTitle: "Apertura hover sospesa (app a schermo intero)",
    hoverOrHotkeyTitle: "Passa il mouse o premi la scorciatoia per aprire roomie",
    fullAutoTitle: "Modalità Full-Auto attiva (non è una sandbox OS)",
  },
  mascot: {
    ariaLabel: "Mascotte {name} ({status})",
    loadingAriaLabel: "Caricamento mascotte…",
    interactAriaLabel: "Clicca per salutare {name} ({status})",
    interactTitle: "Interagisci con {name}",
    enlargeTitle: "Apri anteprima ingrandita di {name}",
    closePreviewAriaLabel: "Chiudi anteprima mascotte",
    previewHint: "Trascina per ruotare 360° · Rotellina per zoom · Doppio clic per reset",
    previewFramingFull: "Figura intera",
    previewFramingPortrait: "Ritratto",
    previewLive: "Live",
    resetViewTitle: "Ripristina vista camera",
    status: {
      idle: "Pronto",
      listening: "In ascolto",
      thinking: "Pensando…",
      tool_call: "Esegue tool",
      permission: "Chiede permesso",
      full_auto: "Full-Auto",
      done: "Completato",
      error: "Errore / Offline",
    },
    emotion: {
      happy: "Felice",
      sad: "Triste",
      cry: "Piange",
      surprised: "Sorpreso",
      confused: "Confuso",
      love: "Affettuoso",
    },
  },
  history: {
    title: "Cronologia chat",
    closeAriaLabel: "Chiudi cronologia",
    searchPlaceholder: "Cerca chat...",
    searchAriaLabel: "Cerca nella cronologia",
    tabSaved: "Cronologia",
    tabTemporary: "Temporanee",
    temporaryHint: "Attive finché la cartella è in tmp",
    clearTemporary: "Svuota",
    clearTemporaryTitle: "Elimina tutte le chat temporanee e rimuovi le cartelle in tmp",
    emptyTemporary: "Nessuna chat temporanea.",
    groupTemporary: "Temporanee",
    groupPinned: "Fissate",
    groupToday: "Oggi",
    groupYesterday: "Ieri",
    groupLast7Days: "Ultimi 7 giorni",
    groupOlder: "Più vecchie",
    filterAllHarnesses: "Tutti",
    filterCurrentCwd: "Questa cartella",
    pinChatAriaLabel: "Fissa chat {title}",
    unpinChatAriaLabel: "Rimuovi pin da {title}",
    saveTempChatAriaLabel: "Salva chat temporanea {title} in cronologia",
    forkChatAriaLabel: "Dirama chat {title}",
    exportChatAriaLabel: "Esporta chat {title} in Markdown",
    favoritesLabel: "Preset",
    removeFavoriteAriaLabel: "Rimuovi preset {label}",
    newTitleAriaLabel: "Nuovo titolo conversazione",
    titlePlaceholder: "Titolo conversazione...",
    saveTitleAriaLabel: "Salva titolo",
    saveTitleHint: "Salva (Invio)",
    cancelEditAriaLabel: "Annulla modifica",
    cancelEditHint: "Annulla (Esc)",
    renameAriaLabel: "Rinomina {title}",
    deleteAriaLabel: "Elimina {title}",
    empty: "Nessuna conversazione trovata.",
    showMoreChats: "Mostra altre conversazioni ({count} rimanenti)",
  },
  message: {
    diffAriaLabel: "Diff {path}",
    showMoreDiffLines: "Mostra +{count} righe ({remaining} rimanenti)",
    showAllDiffLines: "Mostra tutto",
    showFullOutput: "Mostra output completo (+{count} caratteri)",
    toolStatusCompleted: "Completato",
    toolStatusFailed: "Errore",
    toolStatusInProgress: "In corso",
    toolStatusPending: "In attesa",
    toolCallsSummary: "Tool call ({count})",
    toolCallsRunningSuffix: " · {count} in corso",
    toolCallsErrorsSuffix: " · {count} errori",
    reasoning: "Ragionamento",
    jumpToQuotedTitle: "Vai al messaggio citato",
    contextCompacted: "Contesto compresso",
    processingAriaLabel: "Elaborazione in corso",
    permissionRequestAriaLabel: "Richiesta conferma: {title}",
    decisionApplied: "Decisione applicata:",
    allowOnce: "Consenti",
    allowAlways: "Consenti sempre",
    denyOnce: "Nega",
    denyAlways: "Nega sempre",
    streamingSuffix: " · streaming…",
    copyCodeAriaLabel: "Copia codice",
    copyMessageAriaLabel: "Copia messaggio",
    replyMessageAriaLabel: "Rispondi al messaggio",
    copyDiffAriaLabel: "Copia diff unificato per {path}",
    copyDiffTitle: "Copia diff",
    openDiffInIdeAriaLabel: "Apri {path} nell'IDE",
    openDiffInIdeTitle: "Apri nell'IDE",
    attachmentsAriaLabel: "Allegati del messaggio",
    openImagePreviewAriaLabel: "Anteprima immagine {name}",
    closeImagePreviewAriaLabel: "Chiudi anteprima immagine",
    questionCardAriaLabel: "Domanda dell'agente",
    questionSingleHint: "Scelta singola",
    questionMultiHint: "Scelta multipla",
    questionCustomLabel: "Altro (risposta personalizzata)",
    questionCustomPlaceholder: "Scrivi una risposta personalizzata...",
    questionSubmit: "Invia risposta",
    questionSkip: "Salta",
    questionSkipped: "Domanda saltata",
    questionAnswered: "Risposta inviata",
    callout: {
      note: "Note",
      tip: "Tip",
      important: "Important",
      warning: "Warning",
      caution: "Caution",
    },
  },
  orchestrator: {
    name: "Orchestratore",
    roleOrchestrator: "Orchestratore",
    roleExecutor: "Esecutore",
    phasePlanning: "Piano",
    phaseExecuting: "Passo #{iteration}",
    phaseReviewing: "Review #{iteration}",
    modeLabel: "Modalità",
    modePlan: "Plan",
    modeBuild: "Build",
    configureAriaLabel: "Configura orchestratore",
    configureTitle: "Configura orchestratore ed esecutore",
    settingsIntro:
      "Mostra la pillola Orchestratore cross-harness insieme agli harness disponibili per abbinare un modello di pianificazione/review a un modello esecutore.",
    settingsPairSummary: "Coppia: {pair}",
    settingsNotConfigured: "Non ancora configurato — scegli un harness per orchestratore ed esecutore.",
    settingsConfigureButton: "Configura",
    modalTitle: "Configurazione orchestratore",
    modalSubtitle:
      "Seleziona harness, modello e reasoning effort per ciascun ruolo. Entrambi condividono il profilo permessi globale (Ask / Auto-Edit / Full-Auto).",
    harnessLabel: "Harness",
    modelLabel: "Modello",
    reasoningLabel: "Reasoning effort",
    reasoningAuto: "Predefinito / Auto",
    reasoningUnsupported: "Questo harness/modello non espone il reasoning effort.",
    modelDefault: "Predefinito harness",
    selectHarnessPlaceholder: "Seleziona harness…",
    loadingOptions: "Caricamento opzioni…",
    loadingChatAriaLabel: "Caricamento conversazione…",
    loadingSettingsAriaLabel: "Caricamento impostazioni…",
    refreshModelsAriaLabel: "Aggiorna modelli",
    maxIterationsLabel: "Iterazioni massime di review",
    saveButton: "Salva",
    cancelButton: "Annulla",
    notConfiguredNotice: "Configura prima gli harness di Orchestratore ed Esecutore.",
    savedNotice: "Configurazione orchestratore salvata.",
    sharedPermissionNote:
      "Il profilo permessi globale (Ask / Auto-Edit / Full-Auto) si applica ugualmente a entrambi i ruoli.",
    planCardTitle: "Piano di esecuzione",
    planCardVerification: "Verifica",
    planCardTarget: "Esecutore target: {target}",
    planApproveAndBuild: "Approva e avvia Build",
    planReject: "Rifiuta",
    planStatusApproved: "Approvato",
    planStatusRejected: "Rifiutato",
    forkUnavailableNotice: "Il fork non è disponibile in modalità Orchestratore.",
    handoffRoleNotice: "Apertura della sessione ACP di {role} per l'handoff.",
    loadingStartingOrchestrator: "L'orchestratore sta pianificando…",
    loadingExecuting: "L'esecutore sta lavorando…",
    loadingReviewing: "L'orchestratore sta verificando…",
  },
  handoff: {
    title: "Apri sessione in terminale o IDE",
    subtitleLivePrefix: "Prima dello handoff viene eseguito",
    subtitleLiveSuffix: "lato ACP per evitare conflitti di scrittura.",
    subtitleNoSession: "Nessuna sessione ACP attiva ancora: invia prima un messaggio per poter riprendere da terminale.",
    closeAriaLabel: "Chiudi finestra handoff",
    harnessLabel: "Harness",
    acpSessionLabel: "Sessione ACP",
    sessionNotStarted: "non ancora avviata",
    copyResumeCommandAriaLabel: "Copia comando di resume",
    openInIde: "Apri in IDE",
    closeAcpAndOpenTerminal: "Chiudi ACP e apri Terminale",
  },
  skillDelete: {
    titleAgent: "L'agente chiede di eliminare una skill",
    titleUser: "Elimina skill",
    subtitlePrefix: "La cartella della skill (",
    subtitleSuffix: "ed eventuali file aggiuntivi) verrà rimossa definitivamente.",
    cancelAriaLabel: "Annulla eliminazione skill",
    nameLabel: "Nome",
    descriptionLabel: "Descrizione",
    noDescription: "Nessuna descrizione disponibile.",
    deleting: "Eliminazione…",
  },
  mascotDelete: {
    titleAgent: "L'agente chiede di eliminare una mascotte",
    titleUser: "Elimina mascotte",
    subtitle: "Il file di questa mascotte personalizzata verrà rimosso definitivamente.",
    subtitleActiveFallback:
      "Questa mascotte è attualmente attiva. Eliminandola verrà ripristinata la mascotte 3D predefinita Roomie.",
    cancelAriaLabel: "Annulla eliminazione mascotte",
    nameLabel: "Mascotte",
    descriptionLabel: "Descrizione",
    noDescription: "Nessuna descrizione disponibile.",
    deleting: "Eliminazione…",
  },
  mcpDelete: {
    titleAgent: "L'agente chiede di eliminare un server MCP",
    titleUser: "Elimina server MCP",
    subtitle:
      "Questo server MCP utente verrà rimosso da config.toml e dalle nuove sessioni.",
    cancelAriaLabel: "Annulla eliminazione server MCP",
    idLabel: "ID Server",
    targetLabel: "Destinazione",
    disabledBadge: "Disabilitato",
    deleting: "Eliminazione…",
  },
  mcpSave: {
    titleAdd: "L'agente chiede di aggiungere un server MCP",
    titleUpdate: "L'agente chiede di aggiornare un server MCP",
    subtitle:
      "Controlla la configurazione qui sotto prima di salvarla in config.toml ed esporla alle nuove sessioni.",
    cancelAriaLabel: "Annulla salvataggio server MCP",
    stdioWarning:
      "Attenzione: i server MCP stdio avviano un comando locale con i privilegi del tuo utente.",
    idLabel: "ID Server",
    commandLabel: "Comando",
    argsLabel: "Argomenti",
    envLabel: "Variabili ambiente",
    urlLabel: "URL",
    headersLabel: "Header",
    confirmAdd: "Aggiungi server",
    confirmUpdate: "Aggiorna server",
    saving: "Salvataggio…",
  },
  security: {
    baseUrlSchemeError: "Il base URL deve iniziare con http:// o https://",
    anthropicNoMessagesError: "Per provider Anthropic-compatibili il base URL non deve includere /messages.",
    anthropicMustEndV1Error: "Per provider Anthropic-compatibili (@ai-sdk/anthropic) il base URL deve terminare con /v1.",
  },
  palette: {
    ariaLabel: "Command palette",
    placeholder: "Cerca azioni, preset, chat, cartelle, snippet, skill…",
    empty: "Nessun comando trovato.",
    groups: {
      actions: "Azioni",
      presets: "Preset",
      chats: "Chat",
      directories: "Cartelle",
      snippets: "Snippet",
      skills: "Skill",
    },
  },
  settings: {
    subnavAriaLabel: "Sezioni impostazioni",
    sections: {
      general: "Generale",
      harnesses: "Agenti",
      providers: "Modelli API",
      mcp: "MCP",
      skills: "Skills",
      snippets: "Snippet",
      permissions: "Permessi",
      mascot: "Mascotte",
    },
    permissions: {
      intro: "Ispeziona e revoca le regole persistenti Consenti sempre / Nega sempre, inclusa l'allowlist directory per scritture esterne.",
      advisoryTitle: "Nota sul protocollo cooperativo",
      advisoryDesc: "ACP v1 è un protocollo cooperativo e non una sandbox OS. Gli agenti girano con i privilegi dell'utente; le regole hanno natura advisory.",
      rulesGroupTitle: "Regole salvate",
      clearAll: "Cancella tutto",
      empty: "Nessuna regola permessi salvata.",
      externalWriteLabel: "Scrittura file esterna",
      allowAlwaysBadge: "Consenti sempre",
      denyAlwaysBadge: "Nega sempre",
      revoke: "Revoca",
    },
    snippets: {
      intro: "Crea template riutilizzabili richiamabili con comandi / personalizzati o dalle card nello stato vuoto.",
      listTitle: "Snippet salvati",
      empty: "Nessuno snippet salvato.",
      starterBadge: "Avvio rapido",
      addTitle: "Aggiungi snippet",
      editTitle: "Modifica snippet",
      triggerPlaceholder: "/review",
      titlePlaceholder: "Titolo (es. Code Review)",
      contentPlaceholder: "Testo del template inserito nel composer…",
      showInStarterLabel: "Mostra nello stato vuoto",
      showInStarterDesc: "Aggiunge questo snippet come card rapida nelle nuove chat.",
      addButton: "Aggiungi snippet",
      updateButton: "Aggiorna snippet",
      savedNotice: "Snippet salvato.",
      invalidTriggerError: "Il trigger può contenere solo lettere, numeri, '-' o '_'.",
      titleRequiredError: "Inserisci un titolo per lo snippet.",
      contentRequiredError: "Inserisci il contenuto del template.",
    },
    mascot: {
      groupTitle: "Mascotte disponibili",
      groupDesc: "Seleziona la mascotte mostrata nell'header, nel pannello laterale e nello stato vuoto.",
      section3dTitle: "Mascotte 3D",
      section2dTitle: "Mascotte 2D (Pixel-Art)",
      badge3d: "3D",
      badge2d: "2D",
      rescan: "Ricarica",
      scanning: "Scansione…",
      hintTitle: "Crea bundle mascotte 2D e 3D con l'agente",
      hintDesc:
        "Roomie (3D) e Bit (2D) sono entrambe integrate. Chiedi all'agente in chat (usando la skill built-in mascot-designer) di cambiare mascotte, creare una variante 2D di Bit o realizzare un nuovo bundle 2D o 3D con animazioni per ogni emozione e stato di roomie.",
      dirLabel: "Cartella mascotte custom",
      activeBadge: "Attiva",
      customBadge: "Custom",
      builtinTooltip: "Mascotte predefinita integrata (sola lettura, non modificabile né eliminabile).",
      selectAction: "Usa",
      editAction: "Modifica",
      deleteAction: "Elimina",
      editTitle: "Modifica mascotte custom",
      nameLabel: "Nome",
      descriptionLabel: "Descrizione",
      useDefaultOverlaysLabel: "Mantieni le micro-icone di stato predefinite (thinking, permesso, sparkle).",
      jsonLabel: "JSON bundle pixel-art (gridSize, body, front, eyes, animations)",
      json3dLabel: "JSON manifest bundle 3D (model3d, animations3d)",
      save: "Salva",
      saving: "Salvataggio…",
      nameRequired: "Il nome non può essere vuoto.",
      invalidJson: "Definizione JSON mascotte non valida.",
      previewLabel: "Anteprima",
      previewStates: {
        idle: "Idle",
        happy: "Felice",
        sad: "Triste",
        cry: "Piange",
        surprised: "Sorpreso",
        confused: "Confuso",
        love: "Love",
        thinking: "Pensa",
        tool_call: "Tool",
        listening: "Ascolta",
        permission: "Permesso",
        full_auto: "Full-Auto",
        done: "Fatto",
        error: "Errore",
      },
    },
    general: {
      subtitle: "Personalizza aspetto, comportamento del drawer, sessioni, scorciatoie e dettatura.",
      appearanceGroup: "Aspetto",
      themeLabel: "Tema",
      themeAriaLabel: "Tema dell'interfaccia",
      themeDark: "Scuro",
      themeLight: "Chiaro",
      themeSystem: "Sistema",
      languageLabel: "Lingua",
      languageAriaLabel: "Lingua dell'interfaccia",
      monoFontLabel: "Font monospace",
      monoFontDesc: "Usato per blocchi di codice, diff e output shell",
      drawerGroup: "Drawer",
      windowModeTitle: "Modalità finestra",
      windowModeDesc: "Scegli tra drawer ancorato in alto o finestra normale con bordi di sistema.",
      windowModeDrawer: "Drawer ancorato",
      windowModeNative: "Finestra nativa",
      windowModeAriaLabel: "Modalità finestra",
      windowModeRestartHint: "Il cambio modalità riapre la finestra di roomie.",
      openOnHoverTitle: "Apri al passaggio del mouse",
      openOnHoverDesc: "Se disattivato, apri il drawer con click sull'handle o con la hotkey.",
      autoHideTitle: "Collassa automaticamente",
      autoHideDesc: "Nasconde il drawer quando il cursore esce.",
      collapseDelayTitle: "Ritardo di collasso",
      collapseDelayAriaLabel: "Ritardo di collasso (millisecondi)",
      hoverDelayTitle: "Ritardo apertura hover",
      hoverDelayAriaLabel: "Ritardo apertura hover (millisecondi)",
      idleShutdownTitle: "Spegnimento adapter inattivi",
      idleShutdownDesc: "Arresta i processi ACP inattivi dopo un timeout per liberare memoria.",
      idleShutdownOff: "Disabilitato",
      idleShutdownMinutes: "{mins} min",
      notificationsTitle: "Notifiche di sistema",
      notificationsDesc: "Solo quando il drawer è collassato o senza focus.",
      hotkeyTitle: "Scorciatoia globale",
      hotkeyDesc: "Hotkey di sistema per aprire/chiudere il drawer (es. Ctrl+Alt+Space).",
      hotkeySaved: "Scorciatoia globale aggiornata.",
      autostartTitle: "Avvio al login",
      autostartDesc: "Avvia silenziosamente collassato sul bordo superiore all'accesso.",
      closeToTrayTitle: "Mantieni nel system tray alla chiusura",
      closeToTrayDesc: "In modalità finestra nativa, chiudere la finestra nasconde roomie nel tray invece di chiudere l'app.",
      sttGroup: "Input vocale (STT)",
      sttBackendTitle: "Backend di trascrizione",
      sttBackendDesc: "L'audio viene trascritto dentro roomie prima di inviare il prompt.",
      sttBackendLocal: "Whisper locale",
      sttBackendOpenai: "API OpenAI-compatibile",
      sttBackendDisabled: "Disabilitato",
      sttWhisperBinaryTitle: "Binario Whisper CLI",
      sttEndpointTitle: "Endpoint API STT",
      sttModelTitle: "Modello",
      sttLanguageTitle: "Lingua (o auto)",
      sttApiKeyTitle: "API key (keyring OS)",
      sttApiKeySaved: "Salvata nel keyring",
      sttApiKeyPlaceholder: "sk-...",
      sttSaveKey: "Salva chiave",
      sttDeleteKey: "Rimuovi chiave",
      sttWhisperStatusPath: "Trovato nel PATH",
      sttWhisperStatusManaged: "Installato da roomie",
      sttWhisperStatusCustom: "Binario personalizzato",
      sttWhisperStatusMissing: "Non trovato",
      sttWhisperChecking: "Verifica in corso…",
      sttWhisperRefresh: "Ricontrolla",
      sttWhisperDownloadBinary: "Scarica whisper.cpp",
      sttWhisperReinstallBinary: "Aggiorna binario",
      sttWhisperDownloadGpuBinary: "Scarica GPU (CUDA)",
      sttWhisperUseManaged: "Usa scaricato",
      sttWhisperUsePath: "Usa PATH",
      sttWhisperCancel: "Annulla",
      sttWhisperModelCustomOption: "File personalizzato (.bin)…",
      sttWhisperModelCustomPathTitle: "Percorso modello GGML personalizzato",
      sttWhisperModelCustomPathPlaceholder: "/percorso/ggml-model.bin",
      sttWhisperModelDownloaded: "Scaricato",
      sttWhisperModelMissing: "Non scaricato",
      sttWhisperDownloadModel: "Scarica modello",
      sttWhisperDeleteModel: "Elimina modello",
      sttWhisperModelMemoryHint: "Occupazione stimata: ~{mb} MB",
      sttWhisperDeviceTitle: "Memoria / dispositivo modello",
      sttWhisperDeviceCpu: "RAM (CPU)",
      sttWhisperDeviceGpu: "VRAM (GPU)",
      sttWhisperDeviceCpuDesc: "Carica il modello in RAM e passa -ng per forzare l'esecuzione su CPU.",
      sttWhisperDeviceGpuDesc: "Usa l'accelerazione GPU/VRAM quando supportata dalla build di whisper.cpp.",
      sttWhisperDeviceGpuUnsupportedWarn: "La build attuale di whisper.cpp sembra solo CPU (nessun backend GPU rilevato). La trascrizione potrebbe ripiegare sulla CPU.",
      sttWhisperThreadsTitle: "Thread CPU",
      sttWhisperThreadsValue: "{count} thread",
      sttWhisperThreadsDesc: "Core logici rilevati: {max}. Passato a whisper-cli con -t.",
      sttWhisperBinaryOverrideHint: "Lascia whisper-cli per rilevazione automatica su PATH o installazione gestita.",
      sttWhisperStageResolving: "Ricerca ultima release whisper.cpp…",
      sttWhisperStageDownloading: "Download in corso…",
      sttWhisperStageExtracting: "Estrazione archivio…",
      sttWhisperStageDone: "Completato",
      sttWhisperStageCancelled: "Download annullato",
      sessionsGroup: "Sessioni",
      permissionProfileTitle: "Profilo permessi predefinito",
      permissionProfileDesc: "ACP v1 è un protocollo cooperativo, non una sandbox del sistema operativo.",
      permissionProfileAriaLabel: "Profilo permessi",
      defaultCwdTitle: "Working directory predefinita",
      defaultCwdPlaceholder: "/home/utente/progetto",
      openInGroup: "Apri in…",
      terminalTitle: "Terminale",
      terminalDesc: "Vuoto per il rilevamento automatico.",
      terminalAriaLabel: "Comando terminale esterno",
      ideTitle: "IDE",
      ideAriaLabel: "Comando IDE esterno",
      applyChanges: "Applica",
      applyingChanges: "Applicazione…",
      discardChanges: "Scarta",
      changesSaved: "Impostazioni applicate.",
      unsavedChangesHint: "Ci sono modifiche non applicate.",
      unsavedModalTitle: "Modifiche non applicate",
      unsavedModalDesc: "Hai modificato le impostazioni generali senza cliccare su Applica. Vuoi applicare prima di uscire?",
      unsavedModalApplyAndLeave: "Applica",
      unsavedModalDiscardAndLeave: "Scarta",
      unsavedModalStay: "Rimani",
    },
    harnesses: {
      intro: "Harness ACP v1 in ordine di priorità. Le azioni disponibili dipendono dalle capability annunciate da ciascun agente.",
      empty: "Nessun harness ACP caricato. Avvia l'app desktop con Tauri per rilevare gli harness installati.",
      disabled: "Disattivato",
      notInstalled: "Non installato",
      states: {
        stopped: "Inattivo",
        starting: "Avvio…",
        connected: "Connesso",
        auth_required: "Login richiesto",
        disconnected: "Disconnesso",
        error: "Errore",
      },
      customModelsHost: "Host modelli custom",
      enableAriaLabel: "Attiva {name}",
      moveUpAriaLabel: "Sposta {name} su",
      moveDownAriaLabel: "Sposta {name} giù",
      moveUpTitle: "Sposta su",
      moveDownTitle: "Sposta giù",
      binaryNotFoundTooltip: "Binario non trovato nel PATH",
      isolatedDbLabel: "DB isolato:",
      authLabel: "Auth:",
      authHints: {
        opencode: "opencode-login oppure provider API custom dal keyring di roomie",
        agy: "agy acp --login (Google OAuth, Gemini API key oppure Agent Platform)",
        codex: "Login nativo `codex` oppure OpenAI API key configurata in Codex",
        claude_code: "Login nativo `claude` oppure Anthropic API key",
      },
      testing: "Verifica…",
      testConnection: "Verifica connessione",
      handshakeCompleted: "Handshake initialize completato.",
      signInInTerminal: "Accedi nel terminale",
      waitingForTerminalAuth: "In attesa di login nel terminale… verifica automatica in corso.",
      terminalAuthLaunched: "Terminale aperto con: {command}",
      opencodeFallbackTitle: "Fallback OPENCODE_CONFIG_CONTENT",
      opencodeFallbackDesc: "Scrive solo placeholder {env:...} (mai API key in chiaro) in opencode.json globale; sempre reversibile.",
      opencodeFallbackActiveDesc: "Fallback attivo in {path} (gestiti: {ids}).",
      opencodeFallbackEnable: "Abilita fallback reversibile",
      opencodeFallbackRevert: "Ripristina fallback",
      customBadge: "Custom",
      editCustomAdapter: "Modifica adapter",
      deleteCustomAdapter: "Elimina adapter",
      customAdaptersGroupTitle: "Adapter ACP v1 custom",
      customAdaptersIntro: "Aggiungi o modifica adapter ACP v1 stdio generici a caldo senza riavviare roomie né modificare config.toml a mano.",
      customAdapterIdPlaceholder: "id (es. my-agent)",
      customAdapterNamePlaceholder: "Nome visualizzato",
      customAdapterCommandPlaceholder: "Comando (es. my-agent-acp)",
      customAdapterArgsPlaceholder: "Argomenti (es. --stdio)",
      customAdapterEnvLabel: "Variabili ambiente opzionali (KEY=VALUE, usa {env:VAR_NAME} per segreti)",
      customAdapterResumePlaceholder: "Template resume opzionale (es. my-agent --session {sessionId})",
      customAdapterAddButton: "Aggiungi adapter custom",
      customAdapterUpdateButton: "Aggiorna adapter",
      customAdapterSavedNotice: "Adapter custom '{id}' salvato e ricaricato.",
      customAdapterDeletedNotice: "Adapter custom '{id}' eliminato.",
      customAdapterInvalidIdError: "ID adapter: usa solo lettere, numeri, '-' o '_'.",
      customAdapterReservedIdError: "Questo ID è riservato a un harness integrato.",
      customAdapterCommandRequiredError: "Inserisci un comando per l'adapter custom.",
      customAdapterNameRequiredError: "Inserisci un nome visualizzato per l'adapter custom.",
      customAdapterInvalidEnvLineError: "Riga env non valida: '{line}'. Usa il formato KEY=VALUE.",
    },
    providers: {
      intro: "Provider remoti iniettati automaticamente in OpenCode. Le API key restano nel keyring di sistema e non vengono mai scritte su disco.",
      groupTitle: "Provider Remoti",
      empty: "Nessun provider remoto configurato.",
      modelsCount: "{enabled}/{total} modelli",
      keySaved: "Key salvata",
      noKey: "Nessuna key",
      refreshAriaLabel: "Aggiorna modelli di {name}",
      refreshTitle: "Aggiorna modelli da /models",
      hideModelsAriaLabel: "Nascondi modelli di {name}",
      showModelsAriaLabel: "Mostra modelli di {name}",
      collapseModelsTitle: "Comprimi modelli",
      manageModelsTitle: "Gestisci modelli",
      removeProviderAriaLabel: "Rimuovi provider {name}",
      removeProviderTitle: "Rimuovi provider",
      filterModelsPlaceholder: "Filtra modelli…",
      filterModelsAriaLabel: "Filtra modelli di {name}",
      enableAll: "Abilita tutti",
      disableAll: "Disabilita tutti",
      noModelsMatch: "Nessun modello corrisponde al filtro.",
      supportsImagesTitle: "Supporta immagini",
      injectModelAriaLabel: "Inietta modello {id} in OpenCode",
      addGroupTitle: "Aggiungi Provider Remoti",
      idPlaceholder: "id (es. openrouter)",
      idAriaLabel: "ID provider",
      displayNamePlaceholder: "Nome visualizzato",
      displayNameAriaLabel: "Nome visualizzato",
      protocolAriaLabel: "Protocollo provider",
      manualModelPlaceholder: "ID modello manuale (fallback se manca /models)",
      manualModelAriaLabel: "ID modello manuale",
      apiKeyPlaceholder: "API key",
      apiKeyAriaLabel: "API key",
      saving: "Importazione modelli…",
      saveAndImport: "Salva e importa modelli",
      idInvalidError: "ID provider: usa solo lettere, numeri, '-' o '_'.",
      nameRequiredError: "Inserisci un nome visualizzato per il provider.",
      validationFallbackError: "Errore validazione provider.",
      savedWithWarning: "Provider '{id}' salvato ({envHint}). {warning}",
      savedAndImported: "Provider '{id}' salvato: {count} modelli importati da /models e iniettati in OpenCode ({envHint}).",
      refreshedModels: "Provider '{id}' aggiornato: {count} modelli disponibili da /models.",
      testAgentic: "Test agentico",
      localDiscoveryTitle: "Server locali",
      localDiscoveryDesc: "Verifica gli endpoint locali OpenAI-compatibili comuni (Ollama, LM Studio, Strata).",
      scanLocalBtn: "Scansiona server locali",
      scanningLocalBtn: "Scansione…",
      localOnline: "Online",
      localOffline: "Offline",
      useLocalBtn: "Usa",
      testingAgentic: "Test…",
      testAgenticTitle: "Esegue uno smoke test read-only per il tool calling",
    },
    mcp: {
      introPrefix: "Server Model Context Protocol esposti alle sessioni ACP v1 e a OpenCode. I server predefiniti sono gestiti da roomie; i server utente sono salvati in",
      introSuffix: ".",
      roomieGroupTitle: "Roomie MCP",
      screenDesc: "Bridge locale su loopback che cattura lo schermo escludendo la finestra di roomie. Protetto da token effimero e opt-in per singola chat dalla barra del composer.",
      skillsDescPrefix: "Espone le Agent Skills (",
      skillsDescSuffix: ") su richiesta agli agenti ACP v1 e OpenCode.",
      activeCount: "{enabled}/{total} attive",
      manage: "Gestisci",
      userGroupTitle: "User MCP",
      empty: "Nessun server MCP utente configurato.",
      enableAriaLabel: "Abilita server MCP {id}",
      removeAriaLabel: "Rimuovi server MCP {id}",
      removeTitle: "Rimuovi server MCP",
      addTitle: "Aggiungi server MCP",
      idPlaceholder: "id (es. filesystem)",
      idAriaLabel: "ID server MCP",
      transportAriaLabel: "Trasporto server MCP",
      transportStdio: "stdio (locale)",
      transportHttp: "HTTP (remoto / loopback)",
      commandPlaceholder: "Comando (es. npx o uvx)",
      commandAriaLabel: "Comando server MCP",
      argsPlaceholder: "Argomenti (es. -y @modelcontextprotocol/server-filesystem /tmp)",
      argsAriaLabel: "Argomenti server MCP",
      envVarsLabel: "Variabili ambiente opzionali (KEY=VALUE, una per riga)",
      envVarsAriaLabel: "Variabili ambiente MCP",
      urlAriaLabel: "URL server MCP",
      headersLabel: "Header HTTP opzionali (Nome: Valore, uno per riga)",
      headersAriaLabel: "Header HTTP MCP",
      secretHintPrefix: "Per token o API key usa riferimenti",
      secretHintSuffix: "invece di salvare segreti in chiaro.",
      saving: "Salvataggio…",
      addButton: "Aggiungi server MCP",
      idInvalidError: "ID server MCP: usa solo lettere, numeri, '-' o '_'.",
      reservedIdError: "L'ID 'roomie-screen' è riservato a Roomie MCP.",
      stdioCommandRequiredError: "Inserisci un comando per il server MCP stdio.",
      invalidEnvLineError: "Riga env non valida: '{line}'. Usa il formato KEY=VALUE.",
      httpUrlInvalidError: "L'URL del server MCP HTTP deve iniziare con http:// o https://.",
      invalidHeaderLineError: "Header non valido: '{line}'. Usa il formato Nome: Valore.",
      savedNotice: "Server MCP '{id}' salvato. Le nuove sessioni lo riceveranno automaticamente.",
    },
    skills: {
      introPrefix: "Agent Skills (",
      introMiddle: ") esposte su richiesta agli agenti ACP v1 e a OpenCode tramite il server MCP predefinito",
      introSuffix: ". Le skill predefinite di roomie sono in sola lettura.",
      availableGroupTitle: "Skills disponibili",
      detectedTitle: "Elenco skills rilevate",
      activeSummary: "{enabled}/{total} attive nelle cartelle configurate.",
      scanning: "Scansione…",
      rescan: "Riscansiona",
      emptyPrefix: "Nessuna skill trovata. Inserisci cartelle contenenti",
      emptySuffix: "nella cartella predefinita o aggiungi un percorso extra qui sotto.",
      builtinTooltip: "Skill di default di roomie (sola lettura)",
      enableAriaLabel: "Abilita skill {name}",
      deleteAriaLabel: "Elimina skill {name}",
      deleteTitle: "Elimina skill",
      dirsGroupTitle: "Cartelle skills",
      defaultDirDesc: "Cartella predefinita per le skill utente create o aggiornate dagli agenti.",
      extraDirDesc: "Cartella extra",
      removeDirAriaLabel: "Rimuovi cartella skills {dir}",
      removeDirTitle: "Rimuovi cartella",
      addDirTitle: "Aggiungi cartella extra",
      addDirPlaceholder: "/percorso/assoluto/cartella-skills",
      addDirAriaLabel: "Aggiungi cartella skills",
      addDirButton: "Aggiungi cartella",
      addDirRequiredError: "Inserisci il percorso assoluto di una cartella skills.",
    },
  },
};

export const TRANSLATIONS: Record<Language, Translations> = {
  en,
  it,
};

export function getTranslations(language: Language = DEFAULT_LANGUAGE): Translations {
  return TRANSLATIONS[language] ?? TRANSLATIONS[DEFAULT_LANGUAGE];
}

export function formatMessage(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in vars ? String(vars[key]) : `{${key}}`,
  );
}

interface I18nContextValue {
  language: Language;
  t: Translations;
}

const I18nContext = createContext<I18nContextValue>({
  language: DEFAULT_LANGUAGE,
  t: TRANSLATIONS[DEFAULT_LANGUAGE],
});

export function I18nProvider({
  language,
  children,
}: {
  language: Language;
  children: ReactNode;
}) {
  const resolvedLanguage: Language = language === "it" ? "it" : "en";
  const value = useMemo<I18nContextValue>(
    () => ({
      language: resolvedLanguage,
      t: TRANSLATIONS[resolvedLanguage],
    }),
    [resolvedLanguage],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
