ObjC.import('AppKit');
ObjC.import('Foundation');
ObjC.import('CoreGraphics');
ObjC.import('ServiceManagement');

const appName = 'UnSleep Mac';
const release = $.NSBundle.mainBundle.objectForInfoDictionaryKey('CFBundleShortVersionString');
const versionText = 'Version ' + ObjC.unwrap(release);
const runtimeStatus = '/private/var/run/local.manter-mac-acordado/ativo';
const system = $.NSProcessInfo.processInfo;
const files = $.NSFileManager.defaultManager;
const bundleResources = ObjC.unwrap($.NSBundle.mainBundle.resourcePath);
const helperReceipt = '/Library/PrivilegedHelperTools/local.unsleep.power-service/client-hash';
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
const preferences = $.NSUserDefaults.standardUserDefaults;
const lowBatteryKey = 'StopOnLowBattery';
const loginServiceEnabled = 1; // SMAppServiceStatusEnabled
const loginServiceRequiresApproval = 2; // SMAppServiceStatusRequiresApproval
let durationItems, remainingItem, batteryItem, loginItem;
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
    for (const item of durationItems) item.enabled = enabled;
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

function stopSession(reason) {
    if (!session) {
        if (quitRequested) finishQuit();
        return;
    }
    session.stopping = true;
    session.stopReason = reason;
    remainingItem.hidden = true;
    removeLease(session);
    statusText('Restoring sleep…', false, false);
}

function startSession(minutes = 0) {
    if (session) return;
    if (preferences.boolForKey(lowBatteryKey) && isLowBattery()) {
        statusText('Battery is at or below 20%. Connect power to start.', true, false);
        return;
    }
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
    const clientHash = pathText(bundleResources + '/unsleep-client-hash');
    const useTouchID = clientHash && clientHash === pathText(helperReceipt);
    if (useTouchID) {
        task.executableURL = $.NSURL.fileURLWithPath(bundleResources + '/unsleep-client');
        task.arguments = [pulse, token];
    } else {
        task.executableURL = $.NSURL.fileURLWithPath('/usr/bin/osascript');
        task.arguments = ['-l', 'JavaScript', '-e', authScript, workerSource, directory, token];
    }
    task.standardOutput = $.NSFileHandle.fileHandleWithNullDevice;
    task.standardError = errors;
    const newSession = {directory, pulse, token, task, errors, activity, stopping: false, active: false, minutes, deadline: 0, nextBatteryCheck: 0};
    if (!task.launchAndReturnError(null)) {
        removeLease(newSession);
        system.endActivity(activity);
        statusText('Could not request administrator authorization.', true, false);
        return;
    }
    session = newSession;
    statusText('Waiting for macOS authorization…', false, false);
}

function commandOutput(executable, args) {
    const task = $.NSTask.alloc.init;
    const output = $.NSPipe.pipe;
    task.executableURL = $.NSURL.fileURLWithPath(executable);
    task.arguments = args;
    task.standardOutput = output;
    if (!task.launchAndReturnError(null)) return null;
    const data = output.fileHandleForReading.readDataToEndOfFile;
    task.waitUntilExit;
    if (Number(task.terminationStatus) !== 0) return null;
    return ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
}

function isLowBattery() {
    const text = commandOutput('/usr/bin/pmset', ['-g', 'batt']) || '';
    const match = /^Now drawing from 'Battery Power'[^\n]*\n[^\n]*InternalBattery[^\n]*?([0-9]+)%/.exec(text);
    return match !== null && Number(match[1]) <= 20;
}

function setDuration(current, minutes) {
    current.minutes = minutes;
    current.deadline = minutes ? Date.now() + minutes * 60_000 : 0;
    updateCountdown(current);
}

function formatCountdown(seconds) {
    const minutes = Math.floor(seconds / 60);
    const secondsText = String(seconds % 60).padStart(2, '0');
    if (minutes < 60) return minutes + ':' + secondsText;
    return Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0') + ':' + secondsText;
}

function updateCountdown(current) {
    remainingItem.hidden = !current.deadline;
    if (!current.deadline) return;
    const seconds = Math.max(0, Math.ceil((current.deadline - Date.now()) / 1000));
    remainingItem.title = 'Time Left ' + formatCountdown(seconds);
}

function lidState() {
    const text = commandOutput('/usr/sbin/ioreg', ['-r', '-k', 'AppleClamshellState', '-d', '1']) || '';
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
            setDuration(current, current.minutes);
        }
        if (current.active && !current.stopping) {
            const now = Date.now();
            if (current.deadline && now >= current.deadline) {
                stopSession('Timer finished. Normal macOS sleep is enabled.');
                return;
            }
            if (preferences.boolForKey(lowBatteryKey) && now >= current.nextBatteryCheck) {
                current.nextBatteryCheck = now + 15_000;
                if (isLowBattery()) {
                    stopSession('Low battery. Normal macOS sleep is enabled.');
                    return;
                }
            }
            updateCountdown(current);
            updateDisplay(current, lidState(), screenLayout(), sleepDisplay);
        }
        return;
    }

    const data = current.errors.fileHandleForReading.readDataToEndOfFile;
    const errorText = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)) || '';
    const exitStatus = Number(current.task.terminationStatus);
    removeLease(current);
    system.endActivity(current.activity);
    session = null;
    remainingItem.hidden = true;

    if (exitStatus === 0 || /\(-128\)/.test(errorText)) {
        statusText(current.stopReason || 'Normal macOS sleep is enabled.', true, false);
        if (quitRequested) finishQuit();
        return;
    }

    quitRequested = false;
    const important = errorText.split('\n').map(line => line.trim()).find(line =>
        /already exists|already disabled|could not restore|did not confirm|stopped preventing|could not authenticate|sleep service|privileged worker/i.test(line)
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
    protocols: ['NSWindowDelegate', 'NSApplicationDelegate', 'NSMenuDelegate'],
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
        'chooseDuration:': {
            types: ['void', ['id']],
            implementation(sender) {
                const minutes = Number(sender.tag);
                if (session && session.active && !session.stopping) setDuration(session, minutes);
                if (!session) startSession(minutes);
            }
        },
        'toggleLowBattery:': {
            types: ['void', ['id']],
            implementation() {
                const enabled = !preferences.boolForKey(lowBatteryKey);
                preferences.setBoolForKey(enabled, lowBatteryKey);
                batteryItem.state = enabled ? $.NSControlStateValueOn : $.NSControlStateValueOff;
                if (session) session.nextBatteryCheck = 0;
            }
        },
        'toggleLogin:': {
            types: ['void', ['id']],
            implementation() {
                const service = $.SMAppService.mainAppService;
                const state = Number(service.status);
                const error = Ref();
                if (state === loginServiceRequiresApproval) {
                    $.SMAppService.openSystemSettingsLoginItems;
                } else {
                    const success = state === loginServiceEnabled
                        ? service.unregisterAndReturnError(error)
                        : service.registerAndReturnError(error);
                    if (!success) {
                        const alert = $.NSAlert.alloc.init;
                        alert.messageText = 'Could not update Open at Login';
                        alert.informativeText = error[0].localizedDescription;
                        alert.runModal;
                    }
                }
                updateLoginItem();
            }
        },
        'menuWillOpen:': {
            implementation() { updateLoginItem(); }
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
            implementation(sender) {
                sender.orderOut(null);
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

function updateLoginItem() {
    const state = Number($.SMAppService.mainAppService.status);
    loginItem.state = state === loginServiceEnabled
        ? $.NSControlStateValueOn : $.NSControlStateValueOff;
    loginItem.title = state === loginServiceRequiresApproval
        ? 'Open at Login (Approval Required)' : 'Open at Login';
}

function menuBarSymbol(filled) {
    const name = filled ? 'cup.and.saucer.fill' : 'cup.and.saucer';
    const image = $.NSImage.imageWithSystemSymbolNameAccessibilityDescription(name, appName);
    if (image.isNil()) return image;
    const configuration = $.NSImageSymbolConfiguration.configurationWithPointSizeWeight(
        17, $.NSFontWeightRegular
    );
    const cup = image.imageWithSymbolConfiguration(configuration);
    const canvas = $.NSImage.alloc.initWithSize($.NSMakeSize(26, 22));
    canvas.lockFocus;
    const cupBounds = $.NSMakeRect((26 - cup.size.width) / 2, 0, cup.size.width, cup.size.height);
    cup.drawInRectFromRectOperationFraction(cupBounds, $.NSZeroRect, $.NSCompositingOperationSourceOver, 1);
    if (filled) {
        $.NSColor.blackColor.setStroke;
        const steam = $.NSBezierPath.bezierPath;
        steam.lineWidth = 1.1;
        steam.lineCapStyle = 1; // NSLineCapStyleRound
        for (const x of [10, 14]) {
            steam.moveToPoint($.NSMakePoint(x, 16.75));
            steam.curveToPointControlPoint1ControlPoint2(
                $.NSMakePoint(x, 21), $.NSMakePoint(x + 2, 18), $.NSMakePoint(x - 1.5, 19.5)
            );
        }
        steam.stroke;
    }
    canvas.unlockFocus;
    canvas.template = true;
    return canvas;
}

function prepareStatusItem() {
    const menu = $.NSMenu.alloc.init;
    menu.autoenablesItems = false;
    statusToggle = menu.addItemWithTitleActionKeyEquivalent('Prevent Sleep', 'menuToggle:', '');
    statusToggle.target = nativeDelegate;
    menu.delegate = nativeDelegate;
    const durationMenu = $.NSMenu.alloc.init;
    durationMenu.autoenablesItems = false;
    durationItems = [[30, "30 Minutes"], [60, "1 Hour"], [120, "2 Hours"], [0, "Keep Awake Indefinitely"]].map(([minutes, title]) => {
        const item = durationMenu.addItemWithTitleActionKeyEquivalent(title, 'chooseDuration:', '');
        item.target = nativeDelegate;
        item.tag = minutes;
        return item;
    });
    menu.addItemWithTitleActionKeyEquivalent('Keep Awake for…', null, '').submenu = durationMenu;
    remainingItem = menu.addItemWithTitleActionKeyEquivalent('', null, '');
    remainingItem.enabled = false;
    remainingItem.hidden = true;
    menu.addItem($.NSMenuItem.separatorItem);
    batteryItem = menu.addItemWithTitleActionKeyEquivalent('Stop at 20% Battery', 'toggleLowBattery:', '');
    batteryItem.target = nativeDelegate;
    batteryItem.state = preferences.boolForKey(lowBatteryKey) ? $.NSControlStateValueOn : $.NSControlStateValueOff;
    loginItem = menu.addItemWithTitleActionKeyEquivalent('Open at Login', 'toggleLogin:', '');
    loginItem.target = nativeDelegate;
    updateLoginItem();
    menu.addItem($.NSMenuItem.separatorItem);
    const show = menu.addItemWithTitleActionKeyEquivalent('Open Window', 'showWindow:', '');
    show.target = nativeDelegate;
    menu.addItem($.NSMenuItem.separatorItem);
    const quit = menu.addItemWithTitleActionKeyEquivalent('Quit', 'terminate:', '');
    quit.target = app;
    menu.addItemWithTitleActionKeyEquivalent(versionText, null, '').enabled = false;

    inactiveImage = menuBarSymbol(false);
    activeImage = menuBarSymbol(true);
    statusItem = $.NSStatusBar.systemStatusBar.statusItemWithLength($.NSSquareStatusItemLength);
    statusItem.button.setAccessibilityLabel(appName);
    statusItem.button.alignment = 2; // NSTextAlignmentCenter
    statusItem.menu = menu;
    statusItem.visible = true;
}

function prepareWindow() {
    app = $.NSApplication.sharedApplication;
    app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
    nativeDelegate = $.MacAwakeDelegate.alloc.init;
    app.delegate = nativeDelegate;


    const style = $.NSWindowStyleMaskTitled | $.NSWindowStyleMaskClosable;
    window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(
        $.NSMakeRect(0, 0, 440, 256), style, $.NSBackingStoreBuffered, false
    );
    window.title = appName;
    window.releasedWhenClosed = false;
    window.delegate = nativeDelegate;

    const label = $.NSTextField.labelWithString('Prevent Sleep');
    label.font = $.NSFont.boldSystemFontOfSize(15);
    label.frame = $.NSMakeRect(22, 210, 310, 22);
    window.contentView.addSubview(label);

    control = $.NSSwitch.alloc.initWithFrame($.NSMakeRect(371, 207, 47, 26));
    control.setAccessibilityLabel('Prevent Sleep');
    control.target = nativeDelegate;
    control.action = 'switchChanged:';
    window.contentView.addSubview(control);

    status = $.NSTextField.wrappingLabelWithString('');
    status.textColor = $.NSColor.secondaryLabelColor;
    status.frame = $.NSMakeRect(22, 147, 396, 52);
    window.contentView.addSubview(status);

    const description = $.NSTextField.wrappingLabelWithString(
        'Keeps your Mac awake, even with the lid closed. If you’re using only the built-in display, closing the lid turns the display off while the Mac stays awake.\n\n' +
        'Choose Allow Sleep to restore normal sleep, or set a timer from the menu bar.'
    );
    description.frame = $.NSMakeRect(22, 34, 396, 110);
    window.contentView.addSubview(description);

    const footer = $.NSTextField.labelWithString(appName + ' · ' + versionText);
    footer.font = $.NSFont.systemFontOfSize(11);
    footer.textColor = $.NSColor.secondaryLabelColor;
    footer.frame = $.NSMakeRect(22, 13, 396, 16);
    window.contentView.addSubview(footer);
    prepareStatusItem();
    statusText('Normal macOS sleep is enabled.', true, false);

    window.center;
    timer = $.NSTimer.timerWithTimeIntervalTargetSelectorUserInfoRepeats(
        0.5, nativeDelegate, 'onTick:', null, true
    );
    $.NSRunLoop.mainRunLoop.addTimerForMode(timer, $.NSRunLoopCommonModes);
}

function run() {
    prepareWindow();
    app.run;
}
