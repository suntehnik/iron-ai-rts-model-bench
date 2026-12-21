// Test-only transport for Chromium Headless Shell 1260 in a single process.
// The host supports pipes and unnamed AF_UNIX pairs but not socket half-closes.
// No listeners, network addresses, connections or access to other processes.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <fcntl.h>
#include <stdatomic.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>

#define LIMIT 4096
static _Atomic ino_t anonymous[LIMIT];
static _Thread_local int pair[2] = {-1, -1};

static int same_pair_end(int fd) {
    struct stat s;
    return (unsigned)fd < LIMIT && anonymous[fd] && fstat(fd, &s) == 0 &&
           S_ISSOCK(s.st_mode) && anonymous[fd] == s.st_ino;
}

int socketpair(int domain, int type, int protocol, int fds[2]) {
    int (*original)(int,int,int,int*) = dlsym(RTLD_NEXT, "socketpair");
    int rc = original(domain, type, protocol, fds);
    if (rc != 0 || domain != AF_UNIX) return rc;
    for (int i = 0; i < 2; ++i) {
        struct stat s;
        if (fds[i] < LIMIT && fstat(fds[i], &s) == 0) anonymous[fds[i]] = s.st_ino;
    }
    if ((type & ~(SOCK_CLOEXEC | SOCK_NONBLOCK)) == SOCK_SEQPACKET) {
        pair[0] = fds[0];
        pair[1] = fds[1];
    }
    return rc;
}

// Use a one-way pipe for the private startup channel. Both ends are made
// one-way together, so the second request checks the existing direction.
int shutdown(int fd, int how) {
    static _Thread_local int other = -1;
    static _Thread_local ino_t pipe_inode;
    struct stat s;
    if (fd >= 0 && fd == other && fstat(fd, &s) == 0 &&
        S_ISFIFO(s.st_mode) && s.st_ino == pipe_inode &&
        ((how == SHUT_RD && (fcntl(fd,F_GETFL) & O_ACCMODE) == O_WRONLY) ||
         (how == SHUT_WR && (fcntl(fd,F_GETFL) & O_ACCMODE) == O_RDONLY))) {
        other = -1;
        return 0;
    }
    if ((fd == pair[0] || fd == pair[1]) && (how == SHUT_RD || how == SHUT_WR) &&
        same_pair_end(pair[0]) && same_pair_end(pair[1])) {
        int p[2];
        if (pipe2(p, O_CLOEXEC) < 0) return -1;
        other = fd == pair[0] ? pair[1] : pair[0];
        int out = how == SHUT_RD;
        int rc = fstat(p[0], &s);
        if (!rc) {
            pipe_inode = s.st_ino;
            int dest[2] = {fd, other};
            for (int i = 0; i < 2; ++i) {
                int flags = fcntl(dest[i], F_GETFD) & FD_CLOEXEC ? O_CLOEXEC : 0;
                if (dup3(p[out ^ i], dest[i], flags) < 0) { rc = -1; break; }
            }
        }
        pair[0] = pair[1] = -1;
        close(p[0]);
        close(p[1]);
        return rc;
    }
    int (*original)(int,int) = dlsym(RTLD_NEXT, "shutdown");
    return original(fd, how);
}

// Plain writes suffice for the browser's anonymous inter-thread channels.
// Check the inode as well as the descriptor in case of descriptor reuse.
ssize_t send(int fd, const void *buf, size_t n, int flags) {
    if (same_pair_end(fd)) return write(fd, buf, n);
    ssize_t (*original)(int,const void*,size_t,int) = dlsym(RTLD_NEXT, "send");
    return original(fd, buf, n, flags);
}
