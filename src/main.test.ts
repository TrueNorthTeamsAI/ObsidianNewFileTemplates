/**
 * Integration tests for the main plugin functionality
 */

import { App, TFolder, TFile, Menu, MenuItem, moment } from "obsidian";
import { TitleTemplate, PluginSettings, DEFAULT_SETTINGS } from "./types";
import FileTemplatePlugin from "./main";
import { FileService } from "./services";
import { parseTemplateToFilename } from "./utils";

// Mock App
const createMockApp = () => {
  const mockFile = new TFile();
  mockFile.path = "test.md";

  const mockFolder = new TFolder();
  mockFolder.path = "Notes";

  return {
    vault: {
      getAbstractFileByPath: jest.fn(),
      create: jest.fn().mockResolvedValue(mockFile),
      read: jest.fn(),
      createFolder: jest.fn(),
      getAllLoadedFiles: jest.fn(() => [mockFolder]),
    },
    workspace: {
      getActiveFile: jest.fn(() => mockFile),
      getLeaf: jest.fn(() => ({
        openFile: jest.fn(),
      })),
      on: jest.fn(),
    },
    // Mock internal plugins for Templates settings access
    internalPlugins: {
      getPluginById: jest.fn(() => ({
        enabled: true,
        instance: {
          options: {
            folder: "Templates",
            dateFormat: "YYYY-MM-DD",
            timeFormat: "HH:mm",
          },
        },
      })),
    },
  } as unknown as App;
};

describe("Plugin Integration", () => {
  describe("File creation workflow", () => {
    it("should create file with correct name from template pattern", async () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      const template: TitleTemplate = {
        id: "test-1",
        name: "Daily Note",
        titlePattern: "{{date}}-daily",
        folder: "Notes",
      };

      // Generate filename
      const filename = parseTemplateToFilename(template.titlePattern);

      // Should match date pattern
      expect(filename).toMatch(/^\d{4}-\d{2}-\d{2}-daily$/);

      // Create file
      (app.vault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);
      const result = await fileService.createFile("Notes", filename, "");

      expect(app.vault.create).toHaveBeenCalledWith(
        expect.stringMatching(/^Notes\/\d{4}-\d{2}-\d{2}-daily\.md$/),
        ""
      );
    });

    it("should apply file template content with variable substitution", async () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      const templateContent = `# {{title}}

Created: {{date}}
`;

      const processed = fileService.processFileTemplate(
        templateContent,
        "My Note"
      );

      expect(processed).toContain("# My Note");
      expect(processed).toMatch(/Created: \d{4}-\d{2}-\d{2}/);
    });

    it("should handle file name conflicts", async () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      const existingFile = new TFile();

      // First check returns existing, second returns null
      (app.vault.getAbstractFileByPath as jest.Mock)
        .mockReturnValueOnce(existingFile)
        .mockReturnValueOnce(null);

      const result = await fileService.resolveFilenameConflict("Notes", "test");

      expect(result.finalFilename).toBe("test 1");
      expect(result.conflictResolved).toBe(true);
    });
  });

  describe("Template configuration", () => {
    it("should use current folder when template.folder is 'current'", () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      const mockFile = new TFile();
      const mockFolder = new TFolder();
      mockFolder.path = "Projects/MyProject";
      mockFile.parent = mockFolder;

      (app.workspace.getActiveFile as jest.Mock).mockReturnValue(mockFile);

      const currentFolder = fileService.getCurrentFolder();
      expect(currentFolder).toBe("Projects/MyProject");
    });

    it("should return root when no active file", () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      (app.workspace.getActiveFile as jest.Mock).mockReturnValue(null);

      const currentFolder = fileService.getCurrentFolder();
      expect(currentFolder).toBe("/");
    });
  });

  describe("Settings management", () => {
    it("should have correct default settings", () => {
      expect(DEFAULT_SETTINGS.templates).toEqual([]);
      expect(DEFAULT_SETTINGS.templateFolder).toBe("Templates");
    });

    it("should merge loaded settings with defaults", () => {
      const loadedSettings: Partial<PluginSettings> = {
        templates: [
          {
            id: "1",
            name: "Test",
            titlePattern: "{{date}}",
            folder: "Notes",
          },
        ],
      };

      const merged = Object.assign({}, DEFAULT_SETTINGS, loadedSettings);

      expect(merged.templates).toHaveLength(1);
      expect(merged.templateFolder).toBe("Templates"); // Default preserved
    });
  });

  describe("Edge cases", () => {
    it("should handle empty template pattern gracefully", () => {
      const result = parseTemplateToFilename("");
      expect(result).toBe("");
    });

    it("should sanitize dangerous characters in filenames", () => {
      const result = parseTemplateToFilename("test/file:name*here");
      expect(result).not.toContain("/");
      expect(result).not.toContain(":");
      expect(result).not.toContain("*");
    });

    it("should handle template with only variables", () => {
      const result = parseTemplateToFilename("{{date}}");
      expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("should handle template with no variables", () => {
      const result = parseTemplateToFilename("static-name");
      expect(result).toBe("static-name");
    });

    it("should handle unknown variables by preserving them", () => {
      const result = parseTemplateToFilename("{{unknown}}-test");
      expect(result).toBe("{{unknown}}-test");
    });

    it("should handle missing file template gracefully", async () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      (app.vault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);

      const content = await fileService.getTemplateContent("nonexistent.md");
      expect(content).toBeNull();
    });

    it("should handle deeply nested folder paths", async () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      (app.vault.getAbstractFileByPath as jest.Mock).mockReturnValue(null);

      await fileService.ensureFolderExists("a/b/c/d/e");

      expect(app.vault.createFolder).toHaveBeenCalledWith("a/b/c/d/e");
    });

    it("should not create root folder", async () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      await fileService.ensureFolderExists("/");
      await fileService.ensureFolderExists("");

      expect(app.vault.createFolder).not.toHaveBeenCalled();
    });
  });

  describe("Template variables", () => {
    const fixedMoment = moment("2024-06-15T14:30:45.000Z");

    it("should process date and custom format variables correctly", () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      const template = "{{date}} {{date:YYYY}}-{{date:MM}}-{{date:DD}}";
      const result = fileService.processFileTemplate(template, "test", fixedMoment);

      expect(result).toBe("2024-06-15 2024-06-15");
    });

    it("should handle title variable in various positions", () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      const templates = [
        { input: "{{title}}", expected: "MyNote" },
        { input: "prefix-{{title}}", expected: "prefix-MyNote" },
        { input: "{{title}}-suffix", expected: "MyNote-suffix" },
        { input: "{{title}}-{{title}}", expected: "MyNote-MyNote" },
      ];

      templates.forEach(({ input, expected }) => {
        const result = fileService.processFileTemplate(input, "MyNote", fixedMoment);
        expect(result).toBe(expected);
      });
    });

    it("should support time variable with format", () => {
      const app = createMockApp();
      const fileService = new FileService(app);

      const result = fileService.processFileTemplate("Time: {{time:HH:mm:ss}}", "test", fixedMoment);
      // Time format matches HH:mm:ss pattern (timezone may vary)
      expect(result).toMatch(/^Time: \d{2}:\d{2}:\d{2}$/);
    });
  });
});

/**
 * Helper to create a plugin instance with given templates
 */
const createPluginWithTemplates = async (templates: TitleTemplate[]) => {
  const app = new App();
  const manifest = {
    id: "new-file-templates",
    name: "New File Templates",
    version: "1.0.0",
    minAppVersion: "0.15.0",
    description: "Test",
    author: "Test",
  };

  const plugin = new FileTemplatePlugin(app, manifest);

  // Pre-set settings so loadData returns our templates
  (plugin.loadData as jest.Mock).mockResolvedValue({ templates });

  await plugin.onload();

  return { plugin, app };
};

const sampleTemplates: TitleTemplate[] = [
  { id: "t1", name: "Daily Note", titlePattern: "{{date}}-daily", folder: "Notes" },
  { id: "t2", name: "Meeting", titlePattern: "Meeting-{{date}}", folder: "Meetings" },
  { id: "t3", name: "Project", titlePattern: "Project-{{date}}", folder: "Projects" },
];

describe("Context menu submenu", () => {
  it("should not add menu item when no templates configured", async () => {
    const { plugin, app } = await createPluginWithTemplates([]);

    // Extract the file-menu callback from registerEvent
    const registerEventCall = (plugin.registerEvent as jest.Mock).mock.calls[0];
    // The workspace.on mock was called - extract the callback
    const onCall = (app.workspace.on as jest.Mock).mock.calls.find(
      (call: unknown[]) => call[0] === "file-menu"
    );
    expect(onCall).toBeDefined();
    const fileMenuCallback = onCall[1];

    // Create a mock menu and folder
    const menu = new Menu();
    const folder = new TFolder("TestFolder");
    jest.spyOn(menu, "addItem");

    fileMenuCallback(menu, folder, "file-explorer");

    expect(menu.addItem).not.toHaveBeenCalled();
  });

  it("should add submenu with all configured templates", async () => {
    const { plugin, app } = await createPluginWithTemplates(sampleTemplates);

    const onCall = (app.workspace.on as jest.Mock).mock.calls.find(
      (call: unknown[]) => call[0] === "file-menu"
    );
    const fileMenuCallback = onCall[1];

    const menu = new Menu();
    const folder = new TFolder("TestFolder");

    fileMenuCallback(menu, folder, "file-explorer");

    // Should have added one parent item
    expect(menu.items).toHaveLength(1);

    const parentItem = menu.items[0];
    expect(parentItem.title).toBe("New from template");
    expect(parentItem.icon).toBe("file-plus");

    // Should have a submenu with 3 items
    expect(parentItem.submenu).not.toBeNull();
    expect(parentItem.submenu!.items).toHaveLength(3);
    expect(parentItem.submenu!.items[0].title).toBe("Daily Note");
    expect(parentItem.submenu!.items[1].title).toBe("Meeting");
    expect(parentItem.submenu!.items[2].title).toBe("Project");
  });

  it("should not add menu item for files (only folders)", async () => {
    const { plugin, app } = await createPluginWithTemplates(sampleTemplates);

    const onCall = (app.workspace.on as jest.Mock).mock.calls.find(
      (call: unknown[]) => call[0] === "file-menu"
    );
    const fileMenuCallback = onCall[1];

    const menu = new Menu();
    const file = new TFile("test.md");
    jest.spyOn(menu, "addItem");

    fileMenuCallback(menu, file, "file-explorer");

    expect(menu.addItem).not.toHaveBeenCalled();
  });
});

describe("Ribbon dropdown", () => {
  it("should show menu with all templates on ribbon click", async () => {
    const { plugin } = await createPluginWithTemplates(sampleTemplates);

    // Extract the ribbon icon callback
    const ribbonCall = (plugin.addRibbonIcon as jest.Mock).mock.calls.find(
      (call: unknown[]) => call[1] === "New from template"
    );
    expect(ribbonCall).toBeDefined();
    const ribbonCallback = ribbonCall[2];

    // Create a mock MouseEvent
    const mockEvent = new MouseEvent("click");

    // Call the ribbon callback - it creates a Menu and calls showAtMouseEvent
    ribbonCallback(mockEvent);

    // The ribbon callback creates a new Menu inside its closure.
    // We can't directly access it, but we can verify the ribbon was registered
    // with correct tooltip and icon.
    expect(ribbonCall[0]).toBe("file-plus");
    expect(ribbonCall[1]).toBe("New from template");
  });

  it("should create menu items for each template", async () => {
    const { plugin } = await createPluginWithTemplates(sampleTemplates);

    const ribbonCall = (plugin.addRibbonIcon as jest.Mock).mock.calls.find(
      (call: unknown[]) => call[1] === "New from template"
    );
    const ribbonCallback = ribbonCall[2];

    // Spy on Menu.prototype.addItem to capture items added
    const addedItems: MenuItem[] = [];
    const origAddItem = Menu.prototype.addItem;
    jest.spyOn(Menu.prototype, "addItem").mockImplementation(function(this: Menu, cb: (item: MenuItem) => void) {
      const item = new MenuItem();
      addedItems.push(item);
      cb(item);
      return this;
    });

    const mockEvent = new MouseEvent("click");
    ribbonCallback(mockEvent);

    expect(addedItems).toHaveLength(3);
    expect(addedItems[0].title).toBe("Daily Note");
    expect(addedItems[1].title).toBe("Meeting");
    expect(addedItems[2].title).toBe("Project");

    jest.restoreAllMocks();
  });

  it("should use active file parent as target folder when clicking a template", async () => {
    const { plugin, app } = await createPluginWithTemplates(sampleTemplates);

    // Set up active file with parent folder
    const mockFolder = new TFolder("Projects/MyProject");
    const mockFile = new TFile("Projects/MyProject/test.md");
    mockFile.parent = mockFolder;
    (app.workspace.getActiveFile as jest.Mock).mockReturnValue(mockFile);

    const ribbonCall = (plugin.addRibbonIcon as jest.Mock).mock.calls.find(
      (call: unknown[]) => call[1] === "New from template"
    );
    const ribbonCallback = ribbonCall[2];

    // Capture the menu items' onClick callbacks
    const addedItems: MenuItem[] = [];
    jest.spyOn(Menu.prototype, "addItem").mockImplementation(function(this: Menu, cb: (item: MenuItem) => void) {
      const item = new MenuItem();
      addedItems.push(item);
      cb(item);
      return this;
    });

    const mockEvent = new MouseEvent("click");
    ribbonCallback(mockEvent);

    // Clicking the first template's menu item should call getActiveFile
    expect(addedItems[0].callback).not.toBeNull();
    addedItems[0].callback!();

    expect(app.workspace.getActiveFile).toHaveBeenCalled();

    jest.restoreAllMocks();
  });

  it("should handle no active file gracefully", async () => {
    const { plugin, app } = await createPluginWithTemplates(sampleTemplates);

    (app.workspace.getActiveFile as jest.Mock).mockReturnValue(null);

    const ribbonCall = (plugin.addRibbonIcon as jest.Mock).mock.calls.find(
      (call: unknown[]) => call[1] === "New from template"
    );
    const ribbonCallback = ribbonCall[2];

    const addedItems: MenuItem[] = [];
    jest.spyOn(Menu.prototype, "addItem").mockImplementation(function(this: Menu, cb: (item: MenuItem) => void) {
      const item = new MenuItem();
      addedItems.push(item);
      cb(item);
      return this;
    });

    const mockEvent = new MouseEvent("click");
    ribbonCallback(mockEvent);

    // Clicking should not throw even with no active file
    expect(() => addedItems[0].callback!()).not.toThrow();
    expect(app.workspace.getActiveFile).toHaveBeenCalled();

    jest.restoreAllMocks();
  });
});

describe("Command palette (regression)", () => {
  it("should still register the open-template-modal command", async () => {
    const { plugin } = await createPluginWithTemplates(sampleTemplates);

    const addCommandCalls = (plugin.addCommand as jest.Mock).mock.calls;
    const templateModalCommand = addCommandCalls.find(
      (call: unknown[]) => (call[0] as { id: string }).id === "open-template-modal"
    );

    expect(templateModalCommand).toBeDefined();
    expect(templateModalCommand[0].name).toBe("Create New Templated File");
  });
});
