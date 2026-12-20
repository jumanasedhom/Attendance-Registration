const CACHE_NAME =
    "attendance-app-v16";


const APP_FILES = [
    "./",
    "./index.html",
    "./style.css?v=6",
    "./app.js?v=6",
    "./manifest.json",
    "./icon-192.png",
    "./icon-512.png"
];



self.addEventListener(
    "install",
    event => {

        event.waitUntil(

            caches
                .open(
                    CACHE_NAME
                )
                .then(
                    cache =>
                        cache.addAll(
                            APP_FILES
                        )
                )

        );


        self.skipWaiting();

    }
);



self.addEventListener(
    "activate",
    event => {

        event.waitUntil(

            caches
                .keys()
                .then(
                    names =>

                        Promise.all(

                            names.map(
                                name => {

                                    if (
                                        name
                                        !== CACHE_NAME
                                    ) {

                                        return caches
                                            .delete(
                                                name
                                            );
                                    }

                                }
                            )

                        )

                )

        );


        self.clients.claim();

    }
);



self.addEventListener(
    "fetch",
    event => {

        if (
            event.request.method
            !== "GET"
        ) {

            return;
        }


        const requestUrl =
            new URL(
                event.request.url
            );


        // Don't cache Google Apps Script calls
        if (
            requestUrl.origin
            !== self.location.origin
        ) {

            return;
        }


        event.respondWith(

            fetch(
                event.request
            )

                .then(
                    response => {

                        if (
                            response.ok
                        ) {

                            const copy =
                                response.clone();


                            caches
                                .open(
                                    CACHE_NAME
                                )
                                .then(
                                    cache =>

                                        cache.put(
                                            event.request,
                                            copy
                                        )
                                );

                        }


                        return response;

                    }
                )

                .catch(
                    async () => {

                        const cached =
                            await caches.match(
                                event.request
                            );


                        if (cached) {
                            return cached;
                        }


                        if (
                            event.request.mode
                            === "navigate"
                        ) {

                            return caches.match(
                                "./index.html"
                            );
                        }


                        return Response.error();

                    }
                )

        );

    }
);