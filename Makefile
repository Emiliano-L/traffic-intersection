intersection: intersection.c
	gcc intersection.c -Wall -lX11 -lXext -lpthread -o intersection

clean:
	rm -f intersection
