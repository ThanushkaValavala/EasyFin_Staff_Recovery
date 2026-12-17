const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
  createRunOncePlugin,
} = require('expo/config-plugins');

const PLUGIN_NAME = 'withDownloadNotification';
const PLUGIN_VERSION = '1.0.0';

const REQUIRED_VIEW_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

function ensurePostNotificationsPermission(manifest) {
  if (!Array.isArray(manifest['uses-permission'])) {
    manifest['uses-permission'] = [];
  }
  const permName = 'android.permission.POST_NOTIFICATIONS';
  const exists = manifest['uses-permission'].some(
    (item) => item?.$?.['android:name'] === permName
  );
  if (!exists) {
    manifest['uses-permission'].push({
      $: { 'android:name': permName },
    });
  }
}

function ensureViewMimeQueries(manifest) {
  if (!Array.isArray(manifest.queries)) {
    manifest.queries = [{}];
  } else if (manifest.queries.length === 0) {
    manifest.queries.push({});
  }

  const queriesNode = manifest.queries[0];
  if (!Array.isArray(queriesNode.intent)) {
    queriesNode.intent = [];
  }

  for (const mimeType of REQUIRED_VIEW_MIME_TYPES) {
    const alreadyExists = queriesNode.intent.some((intentItem) => {
      const actions = Array.isArray(intentItem?.action) ? intentItem.action : [];
      const dataList = Array.isArray(intentItem?.data) ? intentItem.data : [];
      const hasViewAction = actions.some(
        (a) => a?.$?.['android:name'] === 'android.intent.action.VIEW'
      );
      const hasMime = dataList.some(
        (d) => d?.$?.['android:mimeType'] === mimeType
      );
      return hasViewAction && hasMime;
    });

    if (!alreadyExists) {
      queriesNode.intent.push({
        action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
        data: [{ $: { 'android:mimeType': mimeType } }],
      });
    }
  }
}

function registerPackageInMainApplication(contents) {
  if (contents.includes('DownloadNotificationPackage()')) {
    return contents;
  }

  const applyRegex = /(PackageList\(this\)\.packages\.apply\s*\{[\s\S]*?)(\n\s*\})/;
  if (applyRegex.test(contents)) {
    return contents.replace(
      applyRegex,
      '$1\n          add(DownloadNotificationPackage())$2'
    );
  }

  throw new Error(
    '[withDownloadNotification] Could not locate PackageList(this).packages.apply { ... } in MainApplication.kt'
  );
}

const withDownloadNotification = (config) => {
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    ensurePostNotificationsPermission(manifest);
    ensureViewMimeQueries(manifest);
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const packageName = cfg.android?.package || 'com.easyfin.staffrecovery';
      const targetDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        ...packageName.split('.')
      );
      fs.mkdirSync(targetDir, { recursive: true });

      const templateDir = path.join(__dirname, 'android');
      for (const fileName of [
        'DownloadNotificationModule.kt',
        'DownloadNotificationPackage.kt',
      ]) {
        const srcPath = path.join(templateDir, fileName);
        const destPath = path.join(targetDir, fileName);
        const raw = fs.readFileSync(srcPath, 'utf8');
        const updated = raw.replace(
          /^package\s+[^\r\n]+/m,
          `package ${packageName}`
        );
        fs.writeFileSync(destPath, updated, 'utf8');
      }

      return cfg;
    },
  ]);

  config = withMainApplication(config, (cfg) => {
    if (cfg.modResults.language !== 'kt') {
      throw new Error(
        `[withDownloadNotification] Expected Kotlin MainApplication, found ${cfg.modResults.language}`
      );
    }
    cfg.modResults.contents = registerPackageInMainApplication(
      cfg.modResults.contents
    );
    return cfg;
  });

  return config;
};

module.exports = createRunOncePlugin(
  withDownloadNotification,
  PLUGIN_NAME,
  PLUGIN_VERSION
);
