# Context Menu & Ribbon UX Enhancements

## Overview

Replace the intermediate template picker modal with direct template access from the folder context menu (via submenu) and ribbon button (via dropdown menu). This reduces the note creation flow from 3 steps to 2 steps.

## Background & Motivation

The current plugin adds a single "New Templated File" item to the folder right-click context menu. Clicking it opens a template picker modal, then a title prompt modal. This creates a **three-step flow**:

1. Right-click folder -> click "New Templated File"
2. Modal: pick a template from a fuzzy-search list
3. Modal: enter the note title (if the template has prompt variables)

For a vault with only 5-7 active templates, the intermediate picker modal is unnecessary overhead. Every extra click during note creation interrupts creative flow.

### Goals

- **Reduce clicks**: Eliminate the template picker modal when creating notes from the folder context menu
- **Multiple access patterns**: Provide context menu, ribbon button, and hotkey access to template creation
- **Consistent target folder behavior**: Ribbon button should create notes in the currently active file's folder

### Out of Scope

- Changes to template configuration UI (settings tab)
- Changes to the `PromptEntryModal` (title/prompt entry)
- Changes to template variable processing (`{{date}}`, `{{counter}}`, etc.)
- Changes to Templater integration
- Changes to the command palette flow (keep the modal picker for Ctrl+P access)
- New template types or frontmatter changes
- Mobile-specific UI changes

---

## Key Design Decision: `MenuItem.setSubmenu()` is Undocumented API

`MenuItem.setSubmenu()` is **not part of the official Obsidian public API**. It is absent from the official `obsidian.d.ts` type definitions. However:

- It exists at runtime and has been stable for years (since at least mid-2022)
- Many published community plugins use it (obsidian-editing-toolbar, taskgenius, notebook-navigator)
- There is an open community request to make it public: https://forum.obsidian.md/t/make-setsubmenu-public-api/59175
- Single-level submenus work correctly; known bugs only affect nested sub-sub-menus

**Mitigation:** Create a type augmentation file (`src/types/obsidian-augment.d.ts`) to declare the method. If Obsidian ever removes it, the plugin will fail gracefully at the context menu level only — all other functionality (command palette, hotkeys, ribbon) would remain unaffected.

**Alternative considered:** Using a flat menu instead of a submenu. Rejected because it would add N items directly to the folder context menu, cluttering it.

---

## Implementation Plan

### Phase 1: Type Augmentation for `setSubmenu()`

- [x] Create `src/types/obsidian-augment.d.ts` with MenuItem type augmentation

**File:** `src/types/obsidian-augment.d.ts` (NEW)

```typescript
import 'obsidian';

declare module 'obsidian' {
    interface MenuItem {
        setSubmenu(): Menu;
    }
}
```

**Commit message:** `feat: Add type augmentation for MenuItem.setSubmenu()`

---

### Phase 2: Replace Folder Context Menu with Submenu

- [x] Modify `registerFolderContextMenu()` in `src/main.ts` to use submenu
- [x] Early-return when no templates are configured (hide menu item entirely)
- [x] Each submenu item calls `createFileFromTemplate(template, file)` directly, bypassing `openTemplateModal()`
- [x] Preserve `openTemplateModal()` method and `TemplateSelectModal` class (still used by command palette)
- [x] No import changes needed — all required types already imported

**File:** `src/main.ts` - `registerFolderContextMenu()` method

Current code (lines 130-151):
```typescript
private registerFolderContextMenu(): void {
    this.registerEvent(
      this.app.workspace.on(
        "file-menu",
        (menu: Menu, file: TAbstractFile, source: string) => {
          if (!(file instanceof TFolder)) {
            return;
          }

          menu.addItem((item) => {
            item
              .setTitle("New Templated File")
              .setIcon("file-plus")
              .onClick(() => {
                this.openTemplateModal(file);
              });
          });
        }
      )
    );
  }
```

New code:
```typescript
private registerFolderContextMenu(): void {
    this.registerEvent(
      this.app.workspace.on(
        "file-menu",
        (menu: Menu, file: TAbstractFile, source: string) => {
          if (!(file instanceof TFolder)) {
            return;
          }

          if (this.settings.templates.length === 0) {
            return;
          }

          menu.addItem((item) => {
            item
              .setTitle("New from template")
              .setIcon("file-plus");

            const submenu = item.setSubmenu();
            for (const template of this.settings.templates) {
              submenu.addItem((subItem) => {
                subItem
                  .setTitle(template.name)
                  .onClick(() => {
                    this.createFileFromTemplate(template, file);
                  });
              });
            }
          });
        }
      )
    );
  }
```

**Behavioral note:** The `targetFolder` parameter passed from the context menu now bypasses `openTemplateModal()` entirely and goes straight to `createFileFromTemplate()`. The `openTemplateSelectModal()` function in `TemplateSelectModal.ts` receives `targetFolderOverride` only from the command palette path going forward.

**Commit message:** `feat: Replace context menu item with template submenu`

---

### Phase 3: Replace Ribbon Icon with Template Dropdown

- [x] Replace the ribbon icon click handler in `onload()` to show a `Menu` dropdown
- [x] Keep the icon as `"file-plus"` (no icon change — intentionally preserving the existing icon for visual consistency)
- [x] Update the tooltip text from "Create New Templated File" to "New from template"
- [x] Determine target folder from active file's parent; fall back to `undefined` (lets `createFileFromTemplate` use template's configured folder)
- [x] Add `MouseEvent` type annotation to the callback parameter

**File:** `src/main.ts` - `onload()` ribbon icon block

Current code (lines 68-70):
```typescript
this.addRibbonIcon("file-plus", "Create New Templated File", () => {
    this.openTemplateModal();
});
```

New code:
```typescript
this.addRibbonIcon("file-plus", "New from template", (evt: MouseEvent) => {
    const menu = new Menu();

    for (const template of this.settings.templates) {
        menu.addItem((item) => {
            item
                .setTitle(template.name)
                .onClick(() => {
                    const activeFile = this.app.workspace.getActiveFile();
                    const targetFolder = activeFile?.parent as TFolder | undefined;
                    this.createFileFromTemplate(template, targetFolder);
                });
        });
    }

    menu.showAtMouseEvent(evt);
});
```

**Edge cases:**
- If no file is currently active, `activeFile` is `null`, so `targetFolder` is `undefined`. `createFileFromTemplate` handles this — it falls back to the template's configured default folder or "current" setting
- If the active file is in the vault root, `activeFile.parent` is the root `TFolder`
- If no templates are configured, the menu will be empty. This is acceptable since the user would see an empty dropdown, which is self-explanatory

**Commit message:** `feat: Replace ribbon icon modal with template dropdown menu`

---

### Phase 4: Update Tests

- [x] Update context menu tests in `src/main.test.ts` to verify submenu behavior
- [x] Add ribbon dropdown tests in `src/main.test.ts`
- [x] Verify command palette flow is unaffected (regression)

**File:** `src/main.test.ts` - New/updated test cases

```typescript
describe("Context menu submenu", () => {
  it("should not add menu item when no templates configured", () => {
    // Setup: empty templates array
    // Trigger: file-menu event with TFolder
    // Assert: menu.addItem not called
  });

  it("should add submenu with all configured templates", () => {
    // Setup: 3 templates configured
    // Trigger: file-menu event with TFolder
    // Assert: menu.addItem called once (parent item)
    // Assert: submenu has 3 items matching template names
  });

  it("should pass right-clicked folder to createFileFromTemplate", () => {
    // Setup: template configured, mock folder
    // Trigger: click submenu item
    // Assert: createFileFromTemplate called with (template, clickedFolder)
  });

  it("should not add menu item for files (only folders)", () => {
    // Setup: file-menu event with TFile
    // Assert: menu.addItem not called
  });
});

describe("Ribbon dropdown", () => {
  it("should show menu with all templates on ribbon click", () => {
    // Setup: 3 templates configured
    // Trigger: ribbon icon click
    // Assert: Menu created with 3 items
    // Assert: menu.showAtMouseEvent called
  });

  it("should use active file parent as target folder", () => {
    // Setup: active file in "Projects/MyProject"
    // Trigger: click template in ribbon dropdown
    // Assert: createFileFromTemplate called with parent folder
  });

  it("should pass undefined when no active file", () => {
    // Setup: no active file
    // Trigger: click template in ribbon dropdown
    // Assert: createFileFromTemplate called with undefined folder
  });
});

describe("Command palette (regression)", () => {
  it("should still open template picker modal from command palette", () => {
    // Trigger: open-template-modal command
    // Assert: openTemplateModal called (not createFileFromTemplate directly)
  });
});
```

**Commit message:** `test: Update context menu and ribbon tests for new submenu/dropdown behavior`

---

### Phase 5: Hotkeys Documentation (No Code Changes)

- [x] Verify each template appears in Settings -> Hotkeys as "Create a new [Name] File"
- [x] Verify assigned hotkeys trigger note creation correctly

The plugin already registers a command per template in `registerTemplateCommands()`. Each template appears in the command palette as "New File Templates: Create a new [Template Name] File", and users can assign hotkeys via Settings -> Hotkeys. No code changes are needed.

**User setup instructions (for README if desired):**
1. Go to Obsidian Settings -> Hotkeys
2. Search for "New File Templates"
3. Each configured template appears as "Create a new [Name] File"
4. Click the `+` button next to any template to assign a keyboard shortcut

---

## Technical Reference

### Key Method: `createFileFromTemplate()`

This is the core method that all access patterns (submenu, ribbon, hotkey, command palette) call. It lives in `src/main.ts` on the `FileTemplatePlugin` class:

```typescript
private async createFileFromTemplate(
    template: TitleTemplate,
    targetFolder?: TFolder
): Promise<void>
```

**What it does (in order):**
1. Loads the file template content (if `template.fileTemplate` is set)
2. Extracts prompt variables from both the title pattern and file template
3. If prompts exist, opens `PromptEntryModal` and waits for user input (or returns if cancelled)
4. Determines the target folder: `targetFolder` param > `template.folder === "current"` > `template.folder` path
5. Resolves `{{counter}}` if used in the title pattern
6. Generates the filename from the title pattern via `parseTitleTemplateToFilename()`
7. Substitutes prompt values in the file template content
8. Processes file template variables (`{{title}}`, `{{date}}`, etc.)
9. Creates the file via `FileService.createFile()`
10. Optionally processes with Templater
11. Shows a Notice and opens the new file

**Critical:** This method already handles all the complexity. The modifications in this plan only change **how the template is selected and which folder is passed** — not the creation logic itself.

---

## Files to Create/Modify

| File | Action | Description |
|------|--------|-------------|
| `src/types/obsidian-augment.d.ts` | **Create** | Type augmentation for `MenuItem.setSubmenu()` |
| `src/main.ts` | Modify | Replace `registerFolderContextMenu()` with submenu approach |
| `src/main.ts` | Modify | Replace ribbon icon handler with dropdown menu |
| `src/main.test.ts` | Modify | Update/add tests for submenu and dropdown behavior |

**No other files need to be modified.** The `TemplateSelectModal`, `PromptEntryModal`, `FileService`, and all utility code remain untouched. No imports in `main.ts` need to change.

---

## Build & Development

```bash
# Install dependencies
yarn

# Build
yarn build

# Development with watch
yarn dev

# Run tests
yarn test

# The built output goes to main.js in the project root
# For testing, copy main.js, manifest.json, and styles.css to:
#   <vault>/.obsidian/plugins/new-file-templates/
```

---

## Risk Assessment

| Risk | Impact | Mitigation |
|------|--------|------------|
| `setSubmenu()` removed from Obsidian | Context menu feature breaks; ribbon, hotkeys, command palette unaffected | Type augmentation isolates the dependency; can fall back to flat menu items |
| Empty submenu when no templates configured | Confusing UX | Early-return hides the menu item entirely |
| `activeFile.parent` is null | Ribbon dropdown creates file in wrong folder | `createFileFromTemplate` already handles undefined folder via fallback chain |
| Breaking existing command palette flow | Users lose fuzzy search access | `openTemplateModal()` and `TemplateSelectModal` are preserved, only context menu/ribbon paths change |

---

## Manual Testing Checklist

### Context Menu Submenu
- [ ] Right-clicking a folder shows "New from template" with a submenu arrow
- [ ] Submenu lists all configured templates by name
- [ ] Clicking a template with prompt variables opens the prompt modal
- [ ] Clicking a template without prompt variables creates the file immediately
- [ ] File is created in the right-clicked folder (not the template's default folder)
- [ ] File opens after creation
- [ ] No submenu item appears when zero templates are configured
- [ ] Template names update when templates are added/removed in settings (after reload)

### Ribbon Button Dropdown
- [ ] Clicking the ribbon button shows a dropdown menu
- [ ] Dropdown lists all configured templates
- [ ] Clicking a template creates a note in the active file's parent folder
- [ ] When no file is active, falls back to template's configured default folder
- [ ] Dropdown dismisses when clicking outside
- [ ] Dropdown positions correctly relative to the ribbon button

### Regression
- [ ] Command palette "Create New Templated File" still opens the template picker modal
- [ ] All existing template variable substitution still works (`{{date}}`, `{{counter}}`, `{% prompts %}`)
- [ ] Templater integration still works if enabled
- [ ] File conflict resolution still works (renamed to avoid duplicates)
- [ ] Per-template hotkeys still work via Settings -> Hotkeys
