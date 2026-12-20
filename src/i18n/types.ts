export interface UIStrings {
  nav: {
    home: string;
    posts: string;
    tags: string;
    about: string;
    /** /about 保留原有致谢内容，作者介绍由 /profile 承担 */
    credits: string;
    archives: string;
    search: string;
    /** /now 页面（近况） */
    now: string;
    /** /friends 页面（友链） */
    friends: string;
    /** /notes 页面（说说） */
    notes: string;
    /** /projects 页面（项目） */
    projects: string;
    /**
     * /rss 页面（RSS 订阅说明）。
     *
     * 页眉「更多」菜单和面包屑都用这一条 —— 和 /now 一个待遇：
     * 它是辅助页面，不是内容类型，所以不进主导航。
     */
    rss: string;
    /**
     * 页眉「更多」菜单的标题。
     *
     * 标签 / 归档 / 近况 / 关于这四个辅助页面从页脚搬到了这个菜单里，
     * 所以页眉需要一个词把它们收起来。用「更多」而不是「关于」之类的
     * 具体分类名：这四个页面之间没有共同的"用途"，硬起一个分类名
     * 反而会让人猜不到里面有什么。
     */
    more: string;
  };
  post: {
    updatedAt: string;
    /** 文章目录（TOC）的标题 */
    toc: string;
    /** 窄屏打开/关闭目录抽屉 */
    openToc: string;
    closeToc: string;
    /** 顶部阅读进度条无障碍说明 */
    readingProgress: string;
    /** 代码块默认区域说明 */
    codeBlockLabel: string;
    /**
     * 悬停在正文标题旁那个「#」锚点链接上的说明。
     *
     * 读屏软件会念它 —— 「#」这个符号本身没有语义，
     * 不解释的话用户只会听到「井号，链接」。
     */
    headingLink: string;
    sharePostIntro: string;
    sharePostOn: string;
    sharePostViaEmail: string;
    tagLabel: string;
    backToTop: string;
    editPage: string;
    previousPost: string;
    nextPost: string;
    /**
     * 代码块复制按钮。
     *
     * 【为什么这些文案要放在这里】
     * 它们写在 CopyCodeButton.astro 的 <script> 里（客户端脚本），
     * 而脚本是**在浏览器里跑**的，读不到服务端渲染时用的 t 对象 ——
     * 所以走"服务端把文案渲染进 data-*、脚本再去读"的路子：
     * 文章页把这四条写到 article 的 data-copy-* 上，
     * 和标题锚点用的 data-heading-link-label 是同一套办法。
     * 不能因为"它在 JS 里"就把中文写死在脚本里，那样英文站点会半中半英。
     */
    copy: string;
    /** 读屏软件用的按钮说明，比按钮上的字更完整 */
    copyCode: string;
    copied: string;
    copyFailed: string;
    /** 字数与阅读时长 */
    readingTime: string;
    /** 分享区一键复制文章链接 */
    copyLink: string;
    copyLinkLabel: string;
    linkCopied: string;
    linkCopyFailed: string;
    /** 阅读量与点赞互动 */
    viewsCount: string;
    likePost: string;
    unlikePost: string;
    likedNotice: string;
    unlikedNotice: string;
    likeFailed: string;
    /**
     * 评论区（Giscus）的标题和一行说明。
     *
     * 这两条由文章页在服务端渲染。giscus 自己那个 iframe 里的界面文字
     * 改不了（是它提供的），所以这里只管我们外面这一层。
     */
    comments: string;
    commentsHint: string;
    /**
     * 配置没填全（缺 repoId 或 categoryId）时，代替评论区出现的一行提示。
     * 只在开发环境显示 —— 线上宁可什么都不显示，也不要挂一块"没配对"的告示。
     */
    commentsUnconfigured: string;
  };
  pagination: {
    prev: string;
    next: string;
    /**
     * 页码，例如「第 3 页」。
     *
     * 必须带上 `{{n}}` 占位符（用 tplStr 填）—— 中英文语序不同，
     * 只存「第」这种半截词的话，中文会渲染成「文章 (第 1)」，少一个「页」。
     */
    page: string;
  };
  home: {
    /** 首页徽标文案，例如 “Blog” */
    badge: string;
    /** 首页主介绍段落 */
    heroLead: string;
    /** 首页按钮：查看仓库说明 */
    viewSource: string;
    startReading: string;
    featured: string;
    /** 精选区块副标题 */
    featuredDesc: string;
    /**
     * 首页「动图」区块的标题和副标题。
     *
     * 这一块放两张动画 GIF，用**原始尺寸**（560 宽）而不是铺满 ——
     * 铺满要放大约 3.4 倍，动漫线条会发虚；而且 GIF 放大后体积
     * 按平方增长（560 宽 324 KB → 1920 宽约 2 MB）。
     */
    motionTitle: string;
    motionDesc: string;
    /**
     * 首页「从哪看起」区块的标题。
     *
     * 文章之后提供说说、项目、友链和标签的轻量入口与真实数量。
     * 标签、归档等完整导航仍在页眉「更多」中，避免首页重复铺六张卡片。
     */
    browseTitle: string;
    /** 「从哪看起」区块副标题 */
    browseDesc: string;
    recentPosts: string;
    /** 最近文章区块副标题 */
    recentPostsDesc: string;
    allPosts: string;
  };
  footer: {
    /**
     * 完整版权行，可用 `{{year}}` / `{{author}}` 占位。
     * 放在语言文件里拼好，避免在模板里多个表达式相邻导致空格被 HTML 吞掉。
     */
    copyrightLine: string;
  };
  pages: {
    tagTitle: string;
    tagDesc: string;

    tagsTitle: string;
    tagsDesc: string;
    /** 标签页统计口径，使用 {{tags}} 和 {{refs}} 占位 */
    tagsStats: string;
    tagsFilterPlaceholder: string;
    tagsFilterCount: string;
    tagsFilterEmpty: string;
    tagsFilterClear: string;

    postsTitle: string;
    postsDesc: string;

    archivesTitle: string;
    archivesDesc: string;
    /** 归档页年份快速跳转导航标签 */
    archivesJumpTo: string;

    searchTitle: string;
    searchDesc: string;
    searchInputLabel: string;
    searchPlaceholder: string;
    searchSubmit: string;
    searchPrompt: string;
    searchLoading: string;
    searchEmpty: string;
    searchFailed: string;
    searchResults: string;
    searchQueryTooLong: string;
    searchPopularTags: string;

    /** /now 页面（近况） */
    nowTitle: string;
    nowDesc: string;

    /** /friends 页面（友链） */
    friendsTitle: string;
    friendsDesc: string;

    /** /notes 页面（说说） */
    notesTitle: string;
    notesDesc: string;

    /** /projects 页面（项目） */
    projectsTitle: string;
    projectsDesc: string;

    /** /rss 页面（RSS 订阅说明） */
    rssTitle: string;
    rssDesc: string;
  };
  /**
   * 友链页面上用到的零散文案。
   *
   * 【为什么只剩一个字段】
   * 原来还有 howToTitle / howToDesc / contactHint 三个，
   * 是"想交换友链？把你的信息按这个格式发给我"那段说明用的。
   * 那个区块已经去掉了（这个页面只放我认可的友链，不对外开放申请），
   * 文案跟着删 —— 界面上不显示的东西不要留在文案文件里，
   * 否则以后会分不清哪些还在用。
   */
  friends: {
    /** 一条友链都没有时显示 */
    empty: string;
    /**
     * 列表上方的条数，例如「8 个友链」。
     *
     * 必须带上 `{{n}}` 占位符（用 tplStr 填，见 src/i18n/format.ts）——
     * 中文说「8 个友链」、英文说「8 links」，
     * 中间那个量词没法用拼接拼出来，只能整句存在语言文件里。
     */
    count: string;
    /**
     * 卡片链接的读屏说明，例如「在新窗口打开」。
     *
     * 卡片上会拼成「站名 —— 在新窗口打开」再交给 aria-label，
     * 理由见 src/pages/friends.astro 里 openLabel 那段的注释。
     */
    openSite: string;
  };
  /** 说说页面上用到的零散文案 */
  notes: {
    /** 一条都没有时显示 */
    empty: string;
    /** 全部标签筛选按钮 */
    allTags: string;
    /** 选中标签下为空 */
    emptyForTag: string;
  };
  /** 项目页面上用到的零散文案 */
  projects: {
    /** 一个都没有时显示 */
    empty: string;
    /** 「查看源码」链接的文字 */
    viewSource: string;
  };
  /**
   * /rss 页面上用到的文案。
   *
   * 【为什么分成四段】
   * 页面上正好四块：订阅地址 / 复制按钮 / 如何订阅 / 最新推送文章。
   * 复制按钮那几条是给客户端脚本用的 —— 脚本在浏览器里跑，读不到服务端
   * 渲染时的 t 对象，所以页面把它们写进 button 的 data-* 属性，
   * 脚本再去读（和文章页的代码块复制按钮同一套办法）。
   */
  rss: {
    /** 「订阅地址」分区的标题和说明 */
    feedTitle: string;
    feedDesc: string;
    /** 按钮上的字 */
    copy: string;
    /** 读屏软件用的按钮说明，比按钮上的字更完整 */
    copyLabel: string;
    copied: string;
    copyFailed: string;
    /** 打开原始 XML 那个链接 */
    viewXml: string;
    /** 「如何订阅」分区 */
    howToTitle: string;
    howToDesc: string;
    webGroup: string;
    appGroup: string;
    /** 「最新推送文章」分区 */
    latestTitle: string;
    latestDesc: string;
    allPosts: string;
  };
  /** 全站快捷命令与搜索弹窗 */
  command: {
    title: string;
    placeholder: string;
    groupNavigation: string;
    groupActions: string;
    groupPosts: string;
    actionToggleTheme: string;
    actionFullSearch: string;
    hintNavigate: string;
    hintSelect: string;
    hintClose: string;
    searching: string;
    empty: string;
    failed: string;
    themeSwitchedLight: string;
    themeSwitchedDark: string;
  };
  /** ACG 轻量排版、命令面板扩展动作与文末 RSS 引导 */
  readingExtras: {
    actionRandomPost: string;
    randomPostEmpty: string;
    randomPostFailed: string;
    actionCalmMode: string;
    actionCalmModeOn: string;
    actionCalmModeOff: string;
    calmModeEnabled: string;
    calmModeDisabled: string;
    rssCtaPrompt: string;
    rssCtaAction: string;
    spoilerRevealHint: string;
    spoilerHideHint: string;
  };
  a11y: {
    skipToContent: string;
    primaryNav: string;
    mobileNav: string;
    breadcrumb: string;
    paginationNav: string;
    openMenu: string;
    closeMenu: string;
    toggleTheme: string;
    searchPlaceholder: string;
    noResults: string;
    postsEmpty: string;
    goToPreviousPage: string;
    goToNextPage: string;
    motionPlay: string;
    motionPause: string;
    notifications: string;
    dismissNotification: string;
  };
  notFound: {
    title: string;
    message: string;
    goHome: string;
    searchHint: string;
    latestPosts: string;
  };
  /**
   * 后台（/admin）。
   *
   * 后台只有你一个人用，中英文都写上是为了保持 i18n 结构完整 ——
   * 加文案要同时改三个文件是项目的硬性约定，哪怕暂时用不到英文。
   */
  admin: {
    /** 登录页 */
    loginTitle: string;
    signInWithGithub: string;
    githubHint: string;
    loginDescription: string;
    loginChecking: string;
    loginRedirecting: string;
    loginFailed: string;
    loginCancelled: string;
    loginSessionUnavailable: string;
    loginNoScript: string;
    /** 后台导航 */
    navPosts: string;
    navNotes: string;
    backToSite: string;
    /** 文章列表与回收站 */
    postsTitle: string;
    newPost: string;
    edit: string;
    viewPost: string;
    delete: string;
    confirmDelete: string;
    restore: string;
    deleteForever: string;
    confirmDeleteForever: string;
    restoredNotice: string;
    deletedToTrashNotice: string;
    deletedForeverNotice: string;
    filterAll: string;
    filterPublished: string;
    filterDraft: string;
    filterTrash: string;
    filterSearchPlaceholder: string;
    trashEmpty: string;
    filterNoMatch: string;
    colDeleted: string;
    /** 编辑器 */
    editTitle: string;
    newPostTitle: string;
    fieldTitle: string;
    fieldSlug: string;
    slugHint: string;
    fieldDescription: string;
    fieldBody: string;
    fieldTags: string;
    tagsHint: string;
    fieldStatus: string;
    statusDraft: string;
    statusPublished: string;
    fieldPublishedAt: string;
    publishedAtHint: string;
    clearPublishedAt: string;
    fieldFeatured: string;
    /** 预览与媒体上传 */
    modeEdit: string;
    modePreview: string;
    modeSplit: string;
    previewLoading: string;
    previewEmpty: string;
    previewFailed: string;
    insertImage: string;
    uploadingImage: string;
    uploadImageFailed: string;
    uploadImageHint: string;
    /** 本地草稿保护 */
    localDraftFound: string;
    restoreLocalDraft: string;
    discardLocalDraft: string;
    /** 修订历史 */
    revisionsButton: string;
    revisionsTitle: string;
    revisionsLoading: string;
    revisionsEmpty: string;
    revisionsLoadFailed: string;
    restoreRevision: string;
    confirmRestoreRevision: string;
    revisionRestored: string;
    closeDialog: string;
    /** 保存与状态 */
    save: string;
    saving: string;
    saved: string;
    /** 保存草稿之后的提示：草稿不会出现在站点上 */
    savedAsDraft: string;
    savedPublished: string;
    viewLivePost: string;
    invalidPostId: string;
    titleRequired: string;
    loadFailed: string;
    retryLoad: string;
    /** 浏览器的离开确认用系统文案，这句只用于页面内的未保存状态。 */
    unsavedChanges: string;
    saveFailed: string;
    apiBadRequest: string;
    apiNotFound: string;
    apiSlugTaken: string;
    apiInternal: string;
    apiRequestFailed: string;

    backToList: string;
    logout: string;
    /** 状态提示 */
    loading: string;
    empty: string;
    /** 表格表头 */
    colTitle: string;
    colStatus: string;
    colUpdated: string;
    colActions: string;
    /** 说说后台管理 */
    notesTitle: string;
    noteBodyPlaceholder: string;
    noteTagsPlaceholder: string;
    notePublish: string;
    notePublishing: string;
    notePublished: string;
    noteEmpty: string;
    noteBodyRequired: string;
    noteSaveEdit: string;
    noteCancelEdit: string;
    noteConfirmDelete: string;
    noteDeleted: string;
    noteUpdated: string;
    /** 通用确认弹窗与写作效率辅助 */
    confirmTitle: string;
    confirmAction: string;
    cancelAction: string;
    shortcutSaveHint: string;
    noteShortcutHint: string;
    liveStats: string;
    unsavedDot: string;
    savedClean: string;
    mdToolbarLabel: string;
    mdHeading: string;
    mdBold: string;
    mdItalic: string;
    mdInlineCode: string;
    mdCodeBlock: string;
    mdQuote: string;
    mdLink: string;
    imageUploaded: string;
  };
  /** 实时在线状态与个人动态胶囊（LivePresence / 首页右栏 / 个人页 / 关于页） */
  presence: {
    ariaLabel: string;
    statusOnline: string;
    statusCoding: string;
    statusShader: string;
    statusWatching: string;
    statusListening: string;
    statusReading: string;
    statusAway: string;
    statusSleeping: string;
    statusOffline: string;
    updatedJustNow: string;
    updatedMinutesAgo: string;
    updatedHoursAgo: string;
    latestNoteTitle: string;
    latestNoteMore: string;
    nowUpdatedLabel: string;
    profileTitle: string;
    profileDesc: string;
    profileNowTitle: string;
    profileNowMore: string;
    profileProjectsTitle: string;
    profileProjectsMore: string;
    profileUsesTitle: string;
    profileColophonTitle: string;
    profileColophonLink: string;
    aboutDesc: string;
  };
  /** 后台实时状态与 /now 近况管理（/admin/status） */
  adminStatus: {
    navStatus: string;
    pageTitle: string;
    viewProfile: string;
    viewNow: string;
    presenceTitle: string;
    presenceDesc: string;
    currentStateLabel: string;
    presetsLabel: string;
    presetCoding: string;
    presetShader: string;
    presetWatching: string;
    presetListening: string;
    presetReading: string;
    presetAway: string;
    presetSleeping: string;
    presetOnline: string;
    fieldStatus: string;
    fieldActivity: string;
    fieldActivityPlaceholder: string;
    fieldDetail: string;
    fieldDetailPlaceholder: string;
    fieldTtl: string;
    ttlHint: string;
    savePresence: string;
    savingPresence: string;
    savedPresence: string;
    setOfflineBtn: string;
    presenceExpiredBadge: string;
    nowTitle: string;
    nowDesc: string;
    nowDefaultHint: string;
    fieldUpdatedAt: string;
    addSection: string;
    removeSection: string;
    sectionTitlePlaceholder: string;
    addItem: string;
    removeItem: string;
    itemLabelPlaceholder: string;
    itemTextPlaceholder: string;
    moveUp: string;
    moveDown: string;
    saveNow: string;
    savingNow: string;
    savedNow: string;
    nowValidationError: string;
    loadFailed: string;
  };
  /** 数字花园：系列专栏、成熟度、相关文章、生长日志、说说心情与一键发芽 */
  garden: {
    /** 导航与面包屑 */
    navSeries: string;

    /** /series 列表页与 /series/[slug] 详情页 */
    seriesTitle: string;
    seriesDesc: string;
    seriesEmpty: string;
    seriesBackToPosts: string;
    seriesAllLink: string;
    seriesPostCount: string;
    seriesUpdatedAt: string;
    seriesStartReading: string;
    seriesViewDetail: string;
    seriesDetailDesc: string;
    seriesOrderLabel: string;

    /** 文章内系列导航 */
    seriesNavLabel: string;
    seriesProgress: string;
    seriesTocToggle: string;
    seriesPrev: string;
    seriesNext: string;
    seriesCurrentTag: string;

    /** 文章成熟度（种子 / 萌芽 / 常青） */
    stageLabel: string;
    stageUnset: string;
    stageSeedling: string;
    stageBudding: string;
    stageEvergreen: string;
    stageSeedlingDesc: string;
    stageBuddingDesc: string;
    stageEvergreenDesc: string;

    /** 相关文章 */
    relatedPostsTitle: string;
    relatedSameSeries: string;

    /** 生长日志 */
    growthLogTitle: string;
    growthLogRevisionsCount: string;
    growthLogInitialPublish: string;
    growthLogLatestUpdate: string;
    growthLogSnapshotItem: string;
    growthLogNoRevisions: string;

    /** 说说心情 */
    moodLabel: string;
    moodPlaceholder: string;
    moodClear: string;
    moodCoding: string;
    moodReading: string;
    moodWatching: string;
    moodMusic: string;
    moodThinking: string;
    moodHappy: string;

    /** 后台文章系列与成长阶段字段 */
    adminGardenSection: string;
    fieldSeriesSlug: string;
    seriesSlugPlaceholder: string;
    seriesSlugHint: string;
    fieldSeriesOrder: string;
    seriesOrderPlaceholder: string;
    seriesOrderHint: string;
    seriesOrderInvalid: string;
    fieldStage: string;
    stageHint: string;

    /** 后台说说一键发芽 */
    sproutToDraft: string;
    sprouting: string;
    sproutedNotice: string;
    sproutFailed: string;
  };
  /** 实时 GLSL 着色器沙盒（文章内交互围栏与后台预览共用） */
  shaderSandbox: {
    defaultTitle: string;
    badgeLive: string;
    badgePaused: string;
    badgeError: string;
    play: string;
    pause: string;
    reset: string;
    showCode: string;
    hideCode: string;
    editorLabel: string;
    uniformsHint: string;
    compileErrorTitle: string;
    compileOk: string;
    webglUnsupported: string;
    contextLost: string;
    pausedForMotion: string;
  };
  /** /lab 交互画廊、/projects/[slug] 活档案与首页双窗展示 */
  lab: {
    /** 导航与面包屑 */
    navLab: string;
    navNotes: string;
    navAbout: string;
    navRss: string;

    /** /lab 画廊页 */
    pageTitle: string;
    pageDesc: string;
    filterAll: string;
    filterExperiment: string;
    filterDraft: string;
    kindExperiment: string;
    kindDraft: string;
    loadingDemo: string;
    loadFailed: string;
    relatedProject: string;
    viewProject: string;

    /** 实验画布控件 */
    ctrlGridRes: string;
    ctrlBarycentric: string;
    ctrlShowGrid: string;
    ctrlWireframe: string;
    ctrlReset: string;
    ctrlCoveredPixels: string;
    ctrlBlinnPhong: string;
    ctrlToon: string;
    ctrlShininess: string;
    ctrlBands: string;
    ctrlOutline: string;
    ctrlSplit: string;
    ctrlSmoothK: string;
    ctrlCopyGlsl: string;
    ctrlGlslCopied: string;
    ctrlGlslCopyFailed: string;

    /** /projects 摘要卡与 /projects/[slug] 活档案页 */
    projectsViewDetail: string;
    projectsDemoCount: string;
    projectsBackToList: string;
    projectsLabsTitle: string;
    projectsLabsDesc: string;
    projectsOpenLab: string;
    projectsTimelineTitle: string;
    projectsTimelineDesc: string;
    projectsTimelineStats: string;
    projectsTimelinePostBadge: string;
    projectsTimelineNoteBadge: string;
    projectsTimelineViewNotes: string;

    /** 首页底部「此刻实验 × 心动画面」双窗 */
    showcaseTitle: string;
    showcaseDesc: string;
    showcaseLabBadge: string;
    showcaseLabTitle: string;
    showcaseLabHint: string;
    showcaseActivate: string;
    showcaseActivating: string;
    showcaseEnterLab: string;
    showcaseClipBadge: string;
    showcaseClipCaption: string;
  };
  /** 双向链接、反向引用、悬停词条预览卡与全站扩域搜索徽章 */
  wikiLinks: {
    backlinksTitle: string;
    backlinksDesc: string;
    backlinksCount: string;
    previewLoading: string;
    previewNotFound: string;
    previewReadingTime: string;
    searchKindPost: string;
    searchKindNote: string;
    searchKindProject: string;
  };
  /** 触感音效、生成式氛围底纹与图形学彩蛋 */
  delight: {
    actionSound: string;
    actionSoundOn: string;
    actionSoundOff: string;
    soundEnabled: string;
    soundDisabled: string;
    actionBgPreset: string;
    bgPresetGrid: string;
    bgPresetSakura: string;
    bgPresetContour: string;
    bgPresetSwitched: string;
    bgPresetCalmHint: string;
    actionWireframeScan: string;
    wireframeCalmNotice: string;
    consoleTitle: string;
    consoleTagline: string;
    consoleHint: string;
  };
}
