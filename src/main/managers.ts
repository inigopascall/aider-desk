import { createServer } from 'http';

import type { WindowManager } from '@/window-manager';

import { shutdown } from '@/shutdown';
import { getElectronApp } from '@/app';
import { AgentProfileManager, McpConfigManager, McpManager } from '@/agent';
import { CloudflareTunnelManager, ServerController } from '@/server';
import { ConnectorManager } from '@/connector';
import { ProjectManager } from '@/project';
import { EventManager } from '@/events';
import { ModelManager } from '@/models';
import { DataManager } from '@/data-manager';
import { TerminalManager } from '@/terminal';
import { VersionsManager } from '@/versions';
import { TelemetryManager } from '@/telemetry';
import { GitManager, GitAskpassManager } from '@/git';
import { MemoryManager } from '@/memory/memory-manager';
import { ExtensionManager } from '@/extensions/extension-manager';
import { Store } from '@/store';
import { SERVER_PORT } from '@/constants';
import logger, { initEventLogging } from '@/logger';
import { NetworkManager } from '@/network-manager';
import { EventsHandler } from '@/events-handler';
import { PromptsManager } from '@/prompts';
import { PythonDependenciesInstaller } from '@/python-dependencies-installer';
import { initTaskNavigation } from '@/task-navigation/task-navigation-manager';
import initQuickChat from '@/quick-chat/quick-chat-manager';
import { initRepositoryMappings } from '@/repository-mappings/mappings-manager';
import { startEventLoopMonitor, stopEventLoopMonitor } from '@/diagnostics';

export interface ManagersResult {
  eventsHandler: EventsHandler;
  serverController: ServerController;
  cleanup: () => Promise<void>;
  modelManager: ModelManager;
  agentProfileManager: AgentProfileManager;
  extensionManager: ExtensionManager;
  pythonInstaller: PythonDependenciesInstaller;
  projectManager: ProjectManager;
}

let processCrashGuardsInstalled = false;

const describeError = (value: unknown): { message: string; stack?: string } =>
  value instanceof Error ? { message: value.message, stack: value.stack } : { message: String(value) };

/**
 * Last-resort backstop for rejected async work that escapes any try/catch.
 * Without this handler Node exits the process on the first unhandled rejection,
 * taking every project, task and MCP connection down with it. Uncaught exceptions
 * are deliberately not handled here: continuing after one is unsafe, so they are
 * left to Node's default behaviour.
 */
const installProcessCrashGuards = (): void => {
  if (processCrashGuardsInstalled) {
    return;
  }
  processCrashGuardsInstalled = true;

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled promise rejection; process kept alive', describeError(reason));
  });
};

export const initManagers = async (store: Store, windowManager?: WindowManager): Promise<ManagersResult> => {
  installProcessCrashGuards();

  // Initialize network manager FIRST — must be before any network calls
  const networkManager = new NetworkManager();
  networkManager.init(store.getSettings());

  // Initialize MCP manager
  const mcpManager = new McpManager(undefined, () => store.getSettings().language);
  mcpManager.init().catch((error) => {
    logger.error('[MCP] MCP manager initialization failed, continuing without MCP:', error);
  });

  // Initialize event manager with window manager
  const eventManager = new EventManager(windowManager);

  // Initialize MCP config manager (file-based global + per-project server configuration)
  const mcpConfigManager = new McpConfigManager(eventManager, store);
  await mcpConfigManager.init().catch((error) => {
    logger.error('[MCP] MCP config manager initialization failed, continuing without file-based MCP config:', error);
  });

  // Initialize event-based logging (adds transport to logger)
  initEventLogging(eventManager);

  // Create Python dependencies installer (self-wires status events via EventManager)
  const pythonInstaller = new PythonDependenciesInstaller(eventManager);

  // Initialize model manager
  const modelManager = new ModelManager(store, eventManager, networkManager);

  const telemetryManager = new TelemetryManager(store, modelManager);
  telemetryManager.init().catch((error) => {
    logger.error('[Telemetry] Telemetry initialization failed, continuing without analytics:', error);
  });

  // Initialize data manager
  const dataManager = new DataManager();
  dataManager.init();

  // Opt-in diagnostics (AIDER_DESK_DIAGNOSTICS=true); no-op otherwise
  startEventLoopMonitor();

  // Initialize memory manager (non-blocking - heavy operation with lazy loading)
  const memoryManager = new MemoryManager(store);
  memoryManager.init().catch((error) => {
    logger.error('[Memory] Memory system initialization failed, continuing without memories:', error);
  });

  // Initialize extension manager (non-blocking - errors should not crash app)
  const extensionManager = new ExtensionManager(store, modelManager, eventManager, telemetryManager, memoryManager, mcpConfigManager);
  extensionManager.init().catch((error) => {
    logger.error('[Extensions] Extension system initialization failed, continuing without extensions:', error);
  });

  // Initialize prompts manager (non-blocking - templates compile lazily)
  const promptsManager = new PromptsManager(extensionManager, store);
  promptsManager.init().catch((error) => {
    logger.error('[Prompts] Prompts system initialization failed:', error);
  });

  const gitAskpassManager = new GitAskpassManager(eventManager);
  await gitAskpassManager.init().catch((error) => {
    logger.error('[GitAskpass] Git askpass manager initialization failed:', error);
  });

  const gitManager = new GitManager(gitAskpassManager);

  // Initialize agent profile manager with extension manager for unified profile access.
  // Awaited so global and workflow profiles are loaded before any project can start.
  const agentProfileManager = new AgentProfileManager(eventManager, extensionManager, store);
  await agentProfileManager.init().catch((error) => {
    logger.error('[AgentProfile] Agent profile system initialization failed:', error);
  });

  // Initialize project manager
  const projectManager = new ProjectManager(
    store,
    mcpManager,
    mcpConfigManager,
    telemetryManager,
    dataManager,
    eventManager,
    modelManager,
    gitManager,
    agentProfileManager,
    memoryManager,
    promptsManager,
    extensionManager,
    pythonInstaller,
  );

  // Initialize task navigation (task numbers, topic maps, global search index)
  const taskNavigationManager = initTaskNavigation({ store, projectManager, modelManager });
  const quickChatManager = initQuickChat({ store, projectManager, modelManager, dataManager });

  // Initialize built-in repository mappings (codebase outline, Laravel schema/models/routes)
  const repositoryMappingsManager = initRepositoryMappings({ store, projectManager, modelManager, eventManager });

  // Initialize terminal manager
  const terminalManager = new TerminalManager(eventManager, telemetryManager);

  // Initialize Versions Manager
  const versionsManager = new VersionsManager(eventManager, store, pythonInstaller);

  // Create HTTP server
  const httpServer = createServer();

  // Initialize Cloudflare tunnel manager
  const cloudflareTunnelManager = new CloudflareTunnelManager();

  // Initialize events handler with window manager
  const eventsHandler = new EventsHandler(
    projectManager,
    store,
    mcpManager,
    mcpConfigManager,
    versionsManager,
    modelManager,
    telemetryManager,
    dataManager,
    terminalManager,
    cloudflareTunnelManager,
    eventManager,
    agentProfileManager,
    memoryManager,
    extensionManager,
    networkManager,
    promptsManager,
    windowManager,
    gitAskpassManager,
  );

  // Create and initialize REST API controller with the server
  const serverController = new ServerController(httpServer, projectManager, eventsHandler, store, pythonInstaller);

  // Initialize connector manager with the server
  const connectorManager = new ConnectorManager(httpServer, projectManager, eventManager, store, eventsHandler);

  // Start listening
  httpServer.listen(SERVER_PORT);
  logger.info(`AiderDesk headless server listening on http://localhost:${SERVER_PORT}`);

  let cleanupPromise: Promise<void> | undefined;
  const performCleanup = async (): Promise<void> => {
    try {
      const cleanupActions = [
        { manager: 'cloudflareTunnelManager', run: () => cloudflareTunnelManager.stop() },
        { manager: 'terminalManager', run: () => terminalManager.close() },
        { manager: 'versionsManager', run: () => versionsManager.destroy() },
        { manager: 'connectorManager', run: () => connectorManager.close() },
        { manager: 'serverController', run: () => serverController.close() },
        { manager: 'projectManager', run: () => projectManager.close() },
        { manager: 'mcpManager', run: () => mcpManager.close() },
        { manager: 'mcpConfigManager', run: () => mcpConfigManager.dispose() },
        { manager: 'agentProfileManager', run: () => agentProfileManager.dispose() },
        { manager: 'promptsManager', run: () => promptsManager.dispose() },
        { manager: 'gitAskpassManager', run: () => gitAskpassManager.close() },
        { manager: 'taskNavigationManager', run: () => taskNavigationManager.dispose() },
        { manager: 'quickChatManager', run: () => quickChatManager.dispose() },
        { manager: 'repositoryMappingsManager', run: () => repositoryMappingsManager.dispose() },
      ];
      await Promise.allSettled(cleanupActions.map((action) => shutdown.track(action.manager, action.run, { manager: action.manager })));

      if (shutdown.timedOut) {
        return;
      }

      // Dispose extensions after projects are closed so project/task shutdown events (onProjectStopped, onTaskClosed, onInterrupted)
      // can still be delivered to extensions; disposing earlier would leave dispatchEvent callers waiting on waitForInit forever.
      await shutdown.track('extensionManager', () => extensionManager.dispose(), { manager: 'extensionManager' });
      if (shutdown.timedOut) {
        return;
      }

      await shutdown.track('telemetryManager', () => telemetryManager.destroy(), { manager: 'telemetryManager' }).catch(() => undefined);
      if (shutdown.timedOut) {
        return;
      }
      await shutdown.track('dataManager', () => dataManager.close(), { manager: 'dataManager' });
      stopEventLoopMonitor();
    } catch (error) {
      logger.error('Error during cleanup:', {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  };

  const cleanup = (): Promise<void> => {
    cleanupPromise ??= shutdown.run(performCleanup, () => {
      const app = getElectronApp();
      if (app) {
        app.exit(0);
      } else {
        process.exit(0);
      }
    });
    return cleanupPromise;
  };

  // Handle process signals
  process.on('SIGINT', async () => {
    logger.info('Received SIGINT, shutting down gracefully...');
    await cleanup();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    logger.info('Received SIGTERM, shutting down gracefully...');
    await cleanup();
    process.exit(0);
  });

  return {
    eventsHandler,
    serverController,
    cleanup,
    modelManager,
    agentProfileManager,
    extensionManager,
    pythonInstaller,
    projectManager,
  };
};
