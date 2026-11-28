# Traffic intersection

Operating Systems (CMPS 3600), CSUB. C, pthreads, POSIX semaphores, System V message queues, X11.

Cars drive through one intersection, and **every car is its own thread**. Semaphores decide who goes:
the first car from a direction locks out cross traffic, cars going the same way can share the intersection,
and the last one out unlocks it. A second window, started with `fork()` + `execve()`, shows live stats it
receives from the main program over a System V message queue.

The graphics framework (X11 window, double buffering) was provided by the instructor, Gordon Griesel;
the synchronization, threads and IPC are my work.

## Build and run (Linux with X11)

```bash
sudo apt install libx11-dev libxext-dev
make
./intersection
```

Press `C` to show collisions and `S` to slow the cars down.

## Browser demo (not the original)

The [`browser-demo/`](browser-demo/) folder holds a **demo version** I wrote afterwards so the project can run
on my portfolio site. It's a port of the same algorithm. Each car is a generator-based "thread" and a random scheduler interleaves them, so races and deadlocks really happen. Stress testing it turned up a rare deadlock in the original, and the demo lets you switch between the original locking, the fix, and no locking, and it is clearly separate from the original code
above. See [`browser-demo/README.md`](browser-demo/README.md).
