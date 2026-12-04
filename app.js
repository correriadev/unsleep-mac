ObjC.import('AppKit');
ObjC.import('Foundation');
ObjC.import('CoreGraphics');

const appName = 'UnSleep Mac';
const runtimeStatus = '/private/var/run/local.manter-mac-acordado/ativo';
const system = $.NSProcessInfo.processInfo;
const files = $.NSFileManager.defaultManager;
const authScript = `
function run(args) {
    const host = Application.currentApplication();
    host.includeStandardAdditions = true;
    const quote = value => "'" + value.replace(/'/g, "'\\\\''") + "'";
    const command = '/bin/sh -c ' + quote(args[0]) + ' -- ' +
        quote(args[1]) + ' ' + quote(args[2]);
    return host.doShellScript(command, {administratorPrivileges: true});
}`;

let app, window, control, status, timer, nativeDelegate;
let statusItem, statusToggle, activeImage, inactiveImage;
let session = null;
let quitRequested = false;
let quitApproved = false;

function pathText(path) {
    const value = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
    return value.isNil() ? '' : ObjC.unwrap(value).trim();
}

function statusText(message, enabled, checked) {
    status.stringValue = message;
    control.enabled = enabled;
    control.state = checked ? $.NSControlStateValueOn : $.NSControlStateValueOff;
    statusToggle.enabled = enabled;
    statusToggle.title = enabled
        ? (checked ? 'Allow Sleep' : 'Prevent Sleep')
        : message;
    const symbol = checked ? activeImage : inactiveImage;
    if (symbol.isNil()) {
        statusItem.button.imagePosition = $.NSNoImage;
        statusItem.button.title = '☕';
    } else {
        statusItem.button.title = '';
        statusItem.button.imagePosition = $.NSImageOnly;
        statusItem.button.image = symbol;
    }
    statusItem.button.toolTip = appName + ' — ' + message;
}

function finishQuit() {
    quitApproved = true;
    timer.invalidate;
    app.terminate(null);
}

function refreshLease(current) {
    const attributes = $.NSDictionary.dictionaryWithObjectForKey($.NSDate.date, $.NSFileModificationDate);
    return files.setAttributesOfItemAtPathError(attributes, current.pulse, null);
}

function removeLease(current) {
    files.removeItemAtPathError(current.directory, null);
}

function stopSession() {
    if (!session) {
        if (quitRequested) finishQuit();
        return;
    }
    session.stopping = true;
    removeLease(session);
    statusText('Restoring sleep…', false, false);
}

function startSession() {
    if (session) return;
    const token = ObjC.unwrap($.NSUUID.UUID.UUIDString);
    const directory = ObjC.unwrap(files.temporaryDirectory.path) + '/mac-acordado-' + token;
    const pulse = directory + '/pulso';
    const permissions = $.NSDictionary.dictionaryWithObjectForKey($.NSNumber.numberWithInt(448), $.NSFilePosixPermissions);
    if (!files.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(directory, false, permissions, null) ||
        !files.createFileAtPathContentsAttributes(pulse, $.NSData.data, $.NSDictionary.dictionary)) {
        files.removeItemAtPathError(directory, null);
        statusText('Could not prepare the session.', true, false);
        return;
    }

    const task = $.NSTask.alloc.init;
    const errors = $.NSPipe.pipe;
    const activity = system.beginActivityWithOptionsReason(
        $.NSActivityUserInitiatedAllowingIdleSystemSleep, appName
    );
    task.executableURL = $.NSURL.fileURLWithPath('/usr/bin/osascript');
    task.arguments = ['-l', 'JavaScript', '-e', authScript, workerSource, directory, token];
    task.standardOutput = $.NSFileHandle.fileHandleWithNullDevice;
    task.standardError = errors;
    const newSession = {directory, pulse, token, task, errors, activity, stopping: false, active: false};
    if (!task.launchAndReturnError(null)) {
        removeLease(newSession);
        system.endActivity(activity);
        statusText('Could not request administrator authorization.', true, false);
        return;
    }
    session = newSession;
    statusText('Waiting for macOS authorization…', false, false);
}

function lidState() {
    const task = $.NSTask.alloc.init;
    const output = $.NSPipe.pipe;
    task.executableURL = $.NSURL.fileURLWithPath('/usr/sbin/ioreg');
    task.arguments = ['-r', '-k', 'AppleClamshellState', '-d', '1'];
    task.standardOutput = output;
    if (!task.launchAndReturnError(null)) return null;
    const data = output.fileHandleForReading.readDataToEndOfFile;
    task.waitUntilExit;
    const text = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
    const match = /"AppleClamshellState" = (Yes|No)/.exec(text);
    return match ? match[1] : null;
}

function screenLayout() {
    const screens = $.NSScreen.screens;
    if (!Number(screens.count)) return 'empty';
    for (let i = 0; i < Number(screens.count); i++) {
        const id = screens.objectAtIndex(i).deviceDescription.objectForKey('NSScreenNumber');
        if (id.isNil() || !Number($.CGDisplayIsBuiltin(Number(id.unsignedIntValue)))) return 'external';
    }
    return 'internal';
}

function updateDisplay(current, lid, layout, requestSleep) {
    if (lid === null) return;
    const shouldSleep = current.lastLid === 'No' && lid === 'Yes' &&
        current.lastLayout === 'internal' && layout !== 'external';
    current.lastLid = lid;
    current.lastLayout = layout;
    if (shouldSleep) requestSleep();
}

function sleepDisplay() {
    if (lidState() !== 'Yes' || screenLayout() === 'external') return;
    const task = $.NSTask.alloc.init;
    task.executableURL = $.NSURL.fileURLWithPath('/usr/bin/pmset');
    task.arguments = ['displaysleepnow'];
    if (task.launchAndReturnError(null)) {
        task.waitUntilExit;
        if (Number(task.terminationStatus) === 0) return;
    }
    status.stringValue = 'The Mac is awake, but the display sleep request failed.';
}

function tick() {
    const current = session;
    if (!current) return;

    if (current.task.isRunning) {
        if (!current.stopping && !refreshLease(current)) {
            stopSession();
        }
        if (!current.stopping && !current.active && pathText(runtimeStatus) === current.token) {
            current.active = true;
            statusText('The Mac is set to stay awake.', true, true);
        }
        if (current.active && !current.stopping) updateDisplay(current, lidState(), screenLayout(), sleepDisplay);
        return;
    }

    const data = current.errors.fileHandleForReading.readDataToEndOfFile;
    const errorText = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)) || '';
    const exitStatus = Number(current.task.terminationStatus);
    removeLease(current);
    system.endActivity(current.activity);
    session = null;

    if (exitStatus === 0 || /\(-128\)/.test(errorText)) {
        statusText('Normal macOS sleep is enabled.', true, false);
        if (quitRequested) finishQuit();
        return;
    }

    quitRequested = false;
    const important = errorText.split('\n').map(line => line.trim()).find(line =>
        /already exists|already disabled|could not restore|did not confirm|stopped preventing/i.test(line)
    );
    statusText(important || 'The session failed. Check the sleep settings before closing the lid.', true, false);
}

function requestQuit() {
    if (quitApproved) return;
    quitRequested = true;
    stopSession();
}

ObjC.registerSubclass({
    name: 'MacAwakeDelegate',
    superclass: 'NSObject',
    protocols: ['NSWindowDelegate', 'NSApplicationDelegate'],
    methods: {
        'switchChanged:': {
            types: ['void', ['id']],
            implementation(sender) {
                if (Number(sender.state) === Number($.NSControlStateValueOn)) startSession();
                else stopSession();
            }
        },
        'menuToggle:': {
            types: ['void', ['id']],
            implementation() {
                if (session) stopSession();
                else startSession();
            }
        },
        'showWindow:': {
            types: ['void', ['id']],
            implementation() {
                window.makeKeyAndOrderFront(null);
                app.activateIgnoringOtherApps(true);
            }
        },
        'onTick:': {
            types: ['void', ['id']],
            implementation() { tick(); }
        },
        'windowShouldClose:': {
            implementation() {
                requestQuit();
                return false;
            }
        },
        'applicationShouldTerminate:': {
            implementation() {
                if (quitApproved) return $.NSTerminateNow;
                if (!session) return $.NSTerminateNow;
                requestQuit();
                return $.NSTerminateCancel;
            }
        }
    }
});

function prepareStatusItem() {
    const menu = $.NSMenu.alloc.init;
    menu.autoenablesItems = false;
    statusToggle = menu.addItemWithTitleActionKeyEquivalent('Prevent Sleep', 'menuToggle:', '');
    statusToggle.target = nativeDelegate;
    const show = menu.addItemWithTitleActionKeyEquivalent('Open Window', 'showWindow:', '');
    show.target = nativeDelegate;
    menu.addItem($.NSMenuItem.separatorItem);
    const quit = menu.addItemWithTitleActionKeyEquivalent('Quit', 'terminate:', '');
    quit.target = app;

    inactiveImage = $.NSImage.imageWithSystemSymbolNameAccessibilityDescription('cup.and.saucer', appName);
    activeImage = $.NSImage.imageWithSystemSymbolNameAccessibilityDescription('cup.and.saucer.fill', appName);
    if (!inactiveImage.isNil()) inactiveImage.template = true;
    if (!activeImage.isNil()) activeImage.template = true;
    statusItem = $.NSStatusBar.systemStatusBar.statusItemWithLength($.NSSquareStatusItemLength);
    statusItem.button.setAccessibilityLabel(appName);
    statusItem.menu = menu;
    statusItem.visible = true;
}

function prepareWindow() {
    app = $.NSApplication.sharedApplication;
    app.setActivationPolicy($.NSApplicationActivationPolicyRegular);
    nativeDelegate = $.MacAwakeDelegate.alloc.init;
    app.delegate = nativeDelegate;

    const menuBar = $.NSMenu.alloc.init;
    const menuItem = $.NSMenuItem.alloc.init;
    const applicationMenu = $.NSMenu.alloc.initWithTitle(appName);
    applicationMenu.addItemWithTitleActionKeyEquivalent('Quit ' + appName, 'terminate:', 'q');
    menuItem.submenu = applicationMenu;
    menuBar.addItem(menuItem);
    app.mainMenu = menuBar;

    const style = $.NSWindowStyleMaskTitled | $.NSWindowStyleMaskClosable | $.NSWindowStyleMaskMiniaturizable;
    window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(
        $.NSMakeRect(0, 0, 416, 140), style, $.NSBackingStoreBuffered, false
    );
    window.title = appName;
    window.releasedWhenClosed = false;
    window.delegate = nativeDelegate;

    const label = $.NSTextField.labelWithString('Prevent Sleep');
    label.font = $.NSFont.boldSystemFontOfSize(15);
    label.frame = $.NSMakeRect(22, 93, 290, 22);
    window.contentView.addSubview(label);

    control = $.NSSwitch.alloc.initWithFrame($.NSMakeRect(347, 90, 47, 26));
    control.setAccessibilityLabel(appName);
    control.target = nativeDelegate;
    control.action = 'switchChanged:';
    window.contentView.addSubview(control);

    status = $.NSTextField.wrappingLabelWithString('');
    status.textColor = $.NSColor.secondaryLabelColor;
    status.frame = $.NSMakeRect(22, 14, 372, 66);
    window.contentView.addSubview(status);
    prepareStatusItem();
    statusText('Preparing the session…', false, false);

    window.center;
    window.makeKeyAndOrderFront(null);
    app.activateIgnoringOtherApps(true);
    timer = $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(
        0.5, nativeDelegate, 'onTick:', null, true
    );
}

function run() {
    prepareWindow();
    startSession();
    app.run;
}
