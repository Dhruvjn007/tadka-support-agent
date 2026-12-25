// Everything the online demo runs on. Deploy with infra/README.md. Secrets are never parameters here:
// they are put into Key Vault by infra/secrets.py and read by the apps through a managed identity.

// Azure for Students allows only a few regions. The apps run in Korea Central, because Google's Gemini API refuses
// requests from East Asia (Hong Kong). Key Vault, the identities and the sites stay in East Asia, the only allowed
// region with Static Web Apps.
@description('Region of the apps, their storage and logs.')
param location string = 'koreacentral'
@description('Region of Key Vault, the identities and the two sites.')
param homeLocation string = 'eastasia'
param prefix string = 'tadka'
@description('Your own Azure AD object ID, so you may write the Key Vault secrets.')
param deployerObjectId string
@description('Create the two container apps. False on the first run, before the secrets and images exist.')
param deployApps bool = false
param shopImage string = 'ghcr.io/dhruvjn007/tadka-shop:latest'
param assistantImage string = 'ghcr.io/dhruvjn007/tadka-assistant:latest'
@description('Who may deploy: the main branch of the GitHub repository. GitHub now names owner and repository with their numeric IDs too.')
param githubSubject string = 'repo:Dhruvjn007@153881358/tadka-support-agent@1507812261:ref:refs/heads/main'
@description('Monthly budget for this resource group, in the billing currency.')
param monthlyBudget int = 10
param budgetEmails array
param budgetStart string = utcNow('yyyy-MM-01')
param assistantEnabled bool = true

var suffix = uniqueString(resourceGroup().id)
var kvName = '${prefix}-kv-${take(suffix, 8)}'
var roles = {
  kvSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  kvSecretsOfficer: 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
  contributor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
}

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${prefix}-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    workspaceCapping: { dailyQuotaGb: json('0.1') } // a cap, so logs cannot eat the credit
  }
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: '${prefix}st${take(suffix, 10)}'
  location: location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    allowBlobPublicAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }
}

resource files 'Microsoft.Storage/storageAccounts/fileServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

// Dish pictures (shown to everyone through the shop) and refund photos (only through the shop, with a login).
resource dishShare 'Microsoft.Storage/storageAccounts/fileServices/shares@2023-05-01' = {
  parent: files
  name: 'dishes'
  properties: { shareQuota: 5 }
}

resource refundShare 'Microsoft.Storage/storageAccounts/fileServices/shares@2023-05-01' = {
  parent: files
  name: 'refund-photos'
  properties: { shareQuota: 5 }
}

resource appIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${prefix}-apps'
  location: homeLocation
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: kvName
  location: homeLocation
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
  }
}

resource appsReadSecrets 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, appIdentity.id, roles.kvSecretsUser)
  properties: {
    principalId: appIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.kvSecretsUser)
  }
}

resource deployerWritesSecrets 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, deployerObjectId, roles.kvSecretsOfficer)
  properties: {
    principalId: deployerObjectId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.kvSecretsOfficer)
  }
}

// GitHub Actions signs in as this identity with OIDC: no password or key is stored in GitHub.
resource githubIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${prefix}-github'
  location: homeLocation
}

resource githubMain 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = {
  parent: githubIdentity
  name: 'main-branch'
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: githubSubject
    audiences: ['api://AzureADTokenExchange']
  }
}

resource githubDeploys 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, githubIdentity.id, roles.contributor)
  properties: {
    principalId: githubIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.contributor)
  }
}

resource env 'Microsoft.App/managedEnvironments@2026-07-01' = {
  name: '${prefix}-apps-env'
  location: location
  properties: {
    // Not the new default "Express" kind, which cannot mount file shares. Consumption billing, as before.
    environmentMode: 'WorkloadProfiles'
    workloadProfiles: [{ name: 'Consumption', workloadProfileType: 'Consumption' }]
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

resource envDishes 'Microsoft.App/managedEnvironments/storages@2024-03-01' = {
  parent: env
  name: 'dishes'
  properties: {
    azureFile: {
      accountName: storage.name
      accountKey: storage.listKeys().keys[0].value
      shareName: dishShare.name
      accessMode: 'ReadWrite'
    }
  }
}

resource envRefunds 'Microsoft.App/managedEnvironments/storages@2024-03-01' = {
  parent: env
  name: 'refund-photos'
  properties: {
    azureFile: {
      accountName: storage.name
      accountKey: storage.listKeys().keys[0].value
      shareName: refundShare.name
      accessMode: 'ReadWrite'
    }
  }
}

resource site 'Microsoft.Web/staticSites@2023-12-01' = {
  name: '${prefix}-site'
  location: homeLocation
  sku: { name: 'Free', tier: 'Free' }
  properties: {}
}

resource portal 'Microsoft.Web/staticSites@2023-12-01' = {
  name: '${prefix}-portal'
  location: homeLocation
  sku: { name: 'Free', tier: 'Free' }
  properties: {}
}

var shopName = '${prefix}-shop'
var assistantName = '${prefix}-assistant'
var shopUrl = 'https://${shopName}.${env.properties.defaultDomain}'
var assistantUrl = 'https://${assistantName}.${env.properties.defaultDomain}'
var siteUrl = 'https://${site.properties.defaultHostname}'
var portalUrl = 'https://${portal.properties.defaultHostname}'
var vaultSecret = '${vault.properties.vaultUri}secrets/'
var identity = {
  type: 'UserAssigned'
  userAssignedIdentities: { '${appIdentity.id}': {} }
}

resource shop 'Microsoft.App/containerApps@2024-03-01' = if (deployApps) {
  name: shopName
  location: location
  identity: identity
  dependsOn: [appsReadSecrets]
  properties: {
    managedEnvironmentId: env.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: { external: true, targetPort: 5000, transport: 'auto', allowInsecure: false }
      secrets: map(['mongo-uri', 'jwt-secret', 'agent-jwt-secret', 'photo-check-secret'], name => { name: name, keyVaultUrl: '${vaultSecret}${name}', identity: appIdentity.id })
    }
    template: {
      containers: [
        {
          name: 'shop'
          image: shopImage
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'MONGO_URI', secretRef: 'mongo-uri' }
            { name: 'JWT_SECRET', secretRef: 'jwt-secret' }
            { name: 'AGENT_JWT_SECRET', secretRef: 'agent-jwt-secret' }
            { name: 'PHOTO_CHECK_SECRET', secretRef: 'photo-check-secret' }
            { name: 'AGENT_ENABLED', value: string(assistantEnabled) }
            { name: 'AGENT_URL', value: assistantUrl }
            { name: 'CLIENT_URL', value: '${siteUrl},${portalUrl}' }
            { name: 'FRONTEND_URL', value: siteUrl }
            { name: 'PAYMENT_PROVIDER', value: 'fake' }
            { name: 'REFUND_PHOTO_DIR', value: '/app/private/refund-photos' }
          ]
          volumeMounts: [
            { volumeName: 'dishes', mountPath: '/app/uploads' }
            { volumeName: 'refund-photos', mountPath: '/app/private/refund-photos' }
          ]
          probes: [
            { type: 'Startup', httpGet: { path: '/health', port: 5000 }, periodSeconds: 5, failureThreshold: 24 }
            { type: 'Readiness', httpGet: { path: '/health', port: 5000 }, periodSeconds: 15 }
            { type: 'Liveness', httpGet: { path: '/', port: 5000 }, periodSeconds: 30 }
          ]
        }
      ]
      volumes: [
        { name: 'dishes', storageType: 'AzureFile', storageName: envDishes.name, mountOptions: 'uid=1000,gid=1000,dir_mode=0750,file_mode=0640' }
        { name: 'refund-photos', storageType: 'AzureFile', storageName: envRefunds.name, mountOptions: 'uid=1000,gid=1000,dir_mode=0700,file_mode=0600' }
      ]
      // One copy always ready (an idle copy is billed at a low rate), so the site never waits for a cold start.
      scale: { minReplicas: 1, maxReplicas: 2 }
    }
  }
}

resource assistant 'Microsoft.App/containerApps@2024-03-01' = if (deployApps) {
  name: assistantName
  location: location
  identity: identity
  dependsOn: [appsReadSecrets]
  properties: {
    managedEnvironmentId: env.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: { external: true, targetPort: 8000, transport: 'auto', allowInsecure: false }
      secrets: map(
        ['mongo-uri', 'gemini-api-keys', 'photo-check-secret', 'langfuse-public-key', 'langfuse-secret-key'],
        name => { name: name, keyVaultUrl: '${vaultSecret}${name}', identity: appIdentity.id }
      )
    }
    template: {
      containers: [
        {
          name: 'assistant'
          image: assistantImage
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'MONGO_URI', secretRef: 'mongo-uri' }
            { name: 'GEMINI_API_KEYS', secretRef: 'gemini-api-keys' }
            { name: 'PHOTO_CHECK_SECRET', secretRef: 'photo-check-secret' }
            { name: 'LANGFUSE_PUBLIC_KEY', secretRef: 'langfuse-public-key' }
            { name: 'LANGFUSE_SECRET_KEY', secretRef: 'langfuse-secret-key' }
            { name: 'LANGFUSE_BASE_URL', value: 'https://jp.cloud.langfuse.com' }
            { name: 'LANGFUSE_ENVIRONMENT', value: 'demo' }
            { name: 'DATABASE', value: 'tadka_agent_demo' }
            { name: 'SHOP_API_URL', value: '${shopUrl}/api' }
            { name: 'ALLOWED_ORIGINS', value: siteUrl }
            // Demo limits: lower than on your own computer, so visitors cannot use up the free Gemini requests.
            { name: 'LIMIT_MESSAGES_PER_MINUTE', value: '6' }
            { name: 'LIMIT_MESSAGES_PER_DAY', value: '25' }
            { name: 'LIMIT_TURNS_PER_CHAT', value: '20' }
          ]
          probes: [
            { type: 'Startup', httpGet: { path: '/health', port: 8000 }, periodSeconds: 5, failureThreshold: 24 }
            { type: 'Liveness', httpGet: { path: '/health', port: 8000 }, periodSeconds: 30 }
          ]
        }
      ]
      // Sleeps when nobody chats; the first message after that waits a few seconds.
      scale: {
        minReplicas: 0
        maxReplicas: 2
        rules: [{ name: 'http', http: { metadata: { concurrentRequests: '20' } } }]
      }
    }
  }
}

resource budget 'Microsoft.Consumption/budgets@2023-11-01' = {
  name: '${prefix}-monthly'
  properties: {
    category: 'Cost'
    amount: monthlyBudget
    timeGrain: 'Monthly'
    timePeriod: { startDate: budgetStart }
    notifications: {
      half: { enabled: true, operator: 'GreaterThan', threshold: 50, contactEmails: budgetEmails, thresholdType: 'Actual' }
      most: { enabled: true, operator: 'GreaterThan', threshold: 90, contactEmails: budgetEmails, thresholdType: 'Actual' }
      forecast: { enabled: true, operator: 'GreaterThan', threshold: 100, contactEmails: budgetEmails, thresholdType: 'Forecasted' }
    }
  }
}

output vaultName string = vault.name
output githubClientId string = githubIdentity.properties.clientId
output shopUrl string = shopUrl
output assistantUrl string = assistantUrl
output siteUrl string = siteUrl
output portalUrl string = portalUrl
output siteName string = site.name
output portalName string = portal.name
