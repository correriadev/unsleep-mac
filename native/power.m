#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <dispatch/dispatch.h>
#import <sys/stat.h>
#import <unistd.h>
#import <utime.h>
#import <xpc/xpc.h>

static const char *serviceName = "local.unsleep.power-service";
static NSString *support = @"/Library/PrivilegedHelperTools/local.unsleep.power-service";

#if defined(POWER_SERVER)
static xpc_connection_t owner;
static NSTask *worker;
static NSString *pulse;

static void stopWorker(void) {
    if (pulse) unlink(pulse.fileSystemRepresentation);
    owner = nil;
}

static void respond(xpc_connection_t connection, xpc_object_t request, int status, NSString *message) {
    xpc_object_t reply = xpc_dictionary_create_reply(request);
    if (!reply) return;
    xpc_dictionary_set_int64(reply, "status", status);
    if (message.length) xpc_dictionary_set_string(reply, "message", message.UTF8String);
    xpc_connection_send_message(connection, reply);
}

static void startWorker(xpc_connection_t connection, xpc_object_t request) {
    const char *raw = xpc_dictionary_get_string(request, "token");
    NSUUID *uuid = raw ? [[NSUUID alloc] initWithUUIDString:@(raw)] : nil;
    if (worker || !uuid) {
        respond(connection, request, 1, @"A session already exists or the request was invalid.");
        return;
    }
    char path[] = "/private/var/run/unsleep-session.XXXXXX";
    if (!mkdtemp(path)) {
        respond(connection, request, 1, @"Could not prepare the privileged session.");
        return;
    }
    NSString *root = @(path);
    NSString *lease = [root stringByAppendingPathComponent:[@"mac-acordado-" stringByAppendingString:uuid.UUIDString]];
    NSFileManager *files = NSFileManager.defaultManager;
    NSString *heartbeat = [lease stringByAppendingPathComponent:@"pulso"];
    if (![files createDirectoryAtPath:lease withIntermediateDirectories:NO attributes:nil error:nil] ||
        ![files createFileAtPath:heartbeat contents:NSData.data attributes:nil]) {
        [files removeItemAtPath:root error:nil];
        respond(connection, request, 1, @"Could not prepare the privileged session.");
        return;
    }

    NSPipe *errors = [NSPipe pipe];
    NSTask *task = [NSTask new];
    task.executableURL = [NSURL fileURLWithPath:@"/bin/sh"];
    task.arguments = @[[support stringByAppendingPathComponent:@"worker.sh"], lease, uuid.UUIDString];
    task.environment = @{@"PATH": @"/usr/bin:/bin:/usr/sbin:/sbin"};
    task.standardError = errors;
    task.terminationHandler = ^(NSTask *finished) {
        dispatch_async(dispatch_get_main_queue(), ^{
            stopWorker();
            worker = nil;
            [files removeItemAtPath:root error:nil];
            pulse = nil;
            NSData *data = [errors.fileHandleForReading readDataToEndOfFile];
            NSString *message = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
            respond(connection, request, finished.terminationStatus, message);
        });
    };
    if (![task launchAndReturnError:nil]) {
        [files removeItemAtPath:root error:nil];
        respond(connection, request, 1, @"Could not start the privileged worker.");
        return;
    }
    worker = task;
    owner = connection;
    pulse = heartbeat;
}

int main(int argc, const char *argv[]) {
    if (argc != 3 || geteuid() != 0) return 1;
    uid_t permittedUser = (uid_t)strtoul(argv[2], NULL, 10);
    if (permittedUser == 0) return 1;
    xpc_connection_t listener = xpc_connection_create_mach_service(
        serviceName, dispatch_get_main_queue(), XPC_CONNECTION_MACH_SERVICE_LISTENER);
    if (!listener) return 1;
    xpc_connection_set_event_handler(listener, ^(xpc_object_t object) {
        if (xpc_get_type(object) != XPC_TYPE_CONNECTION) return;
        xpc_connection_t connection = (xpc_connection_t)object;
        if (xpc_connection_set_peer_code_signing_requirement(connection, argv[1]) != 0) {
            xpc_connection_cancel(connection);
            return;
        }
        xpc_connection_set_target_queue(connection, dispatch_get_main_queue());
        xpc_connection_set_event_handler(connection, ^(xpc_object_t message) {
            if (xpc_get_type(message) == XPC_TYPE_ERROR) {
                if (connection == owner) stopWorker();
                xpc_connection_set_event_handler(connection, ^(xpc_object_t ignored) { (void)ignored; });
                xpc_connection_cancel(connection);
                return;
            }
            if (xpc_get_type(message) != XPC_TYPE_DICTIONARY || xpc_connection_get_euid(connection) != permittedUser) return;
            const char *action = xpc_dictionary_get_string(message, "action");
            if (!action) return;
            if (!strcmp(action, "start")) startWorker(connection, message);
            if (connection != owner) return;
            if (!strcmp(action, "heartbeat")) utime(pulse.fileSystemRepresentation, NULL);
            if (!strcmp(action, "stop")) stopWorker();
        });
        xpc_connection_activate(connection);
    });
    xpc_connection_activate(listener);
    dispatch_main();
}
#else
static xpc_connection_t connection;
static BOOL stopping;

static xpc_object_t request(const char *action) {
    xpc_object_t message = xpc_dictionary_create_empty();
    xpc_dictionary_set_string(message, "action", action);
    return message;
}

static void fail(const char *message) {
    fprintf(stderr, "%s\n", message);
    exit(1);
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 3) return 2;
        const char *heartbeat = argv[1];
        LAContext *context = [LAContext new];
        dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
        dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, 0), NSEC_PER_SEC, NSEC_PER_SEC / 10);
        dispatch_source_set_event_handler(timer, ^{
            struct stat info;
            time_t now = time(NULL);
            if (lstat(heartbeat, &info) != 0 || !S_ISREG(info.st_mode) ||
                info.st_mtime > now || now - info.st_mtime >= 5) {
                if (!connection) {
                    [context invalidate];
                    exit(0);
                }
                if (!stopping) xpc_connection_send_message(connection, request("stop"));
                stopping = YES;
            } else if (connection && !stopping) {
                xpc_connection_send_message(connection, request("heartbeat"));
            }
        });
        dispatch_activate(timer);
        [context evaluatePolicy:LAPolicyDeviceOwnerAuthentication
                localizedReason:@"Authorize this session to keep your Mac awake."
                          reply:^(BOOL success, NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (!success) {
                    if ([error.domain isEqualToString:LAErrorDomain] && error.code == LAErrorUserCancel) exit(0);
                    fail("Could not authenticate this session.");
                }
                connection = xpc_connection_create_mach_service(
                    serviceName, dispatch_get_main_queue(), XPC_CONNECTION_MACH_SERVICE_PRIVILEGED);
                if (!connection) fail("Could not connect to the sleep service.");
                xpc_connection_set_event_handler(connection, ^(xpc_object_t event) {
                    if (xpc_get_type(event) == XPC_TYPE_ERROR) fail("The sleep service disconnected.");
                });
                xpc_connection_activate(connection);
                xpc_object_t start = request("start");
                xpc_dictionary_set_string(start, "token", argv[2]);
                xpc_connection_send_message_with_reply(connection, start, dispatch_get_main_queue(), ^(xpc_object_t reply) {
                    if (xpc_get_type(reply) != XPC_TYPE_DICTIONARY) fail("The sleep service rejected the request.");
                    const char *message = xpc_dictionary_get_string(reply, "message");
                    if (message) fprintf(stderr, "%s\n", message);
                    dispatch_source_cancel(timer);
                    exit(xpc_dictionary_get_int64(reply, "status") ? 1 : 0);
                });
            });
        }];
        dispatch_main();
    }
}
#endif
