FROM emscripten/emsdk:4.0.23@sha256:86537645c51e44899812d29820ee3b64b96c321ebb2aba4416a04ceeb1bcde62
RUN apt-get update && apt-get install -y --no-install-recommends autoconf automake libtool pkg-config && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY source.tar.gz attrib-tail.patch mtext-mask.patch embedded-mtext.patch constraint-group.patch application-objects.patch /tmp/
RUN tar -xzf /tmp/source.tar.gz && patch -p1 < /tmp/attrib-tail.patch && patch -p1 < /tmp/mtext-mask.patch && patch -p1 < /tmp/embedded-mtext.patch && patch -p1 < /tmp/constraint-group.patch && patch -p1 < /tmp/application-objects.patch
COPY object-recovery.patch /tmp/
RUN patch -p1 < /tmp/object-recovery.patch
RUN autoreconf --force --install -I m4
RUN mkdir /build && cd /build && emconfigure /src/configure CFLAGS="-O2 -sUSE_ZLIB=1 -DNDEBUG" CC=emcc --enable-release --enable-debug --enable-trace --disable-docs --disable-write --disable-python --disable-bindings --disable-shared --disable-json
RUN cd /build && emmake make -C src -j2
COPY eed-binding.patch /tmp/
RUN patch -p1 < /tmp/eed-binding.patch
RUN mkdir /out && cd /build && emcc /src/bindings/javascript/embind/*.cpp src/*.o -O2 -lembind -std=c++17 -Isrc -I/src/src -I/src/include -o /out/libredwg-web.js -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sMAXIMUM_MEMORY=4GB -sMALLOC=mimalloc -sEXPORT_ES6=1 -sMODULARIZE=1 -sEXPORT_NAME=createModule -sEXPORTED_RUNTIME_METHODS=FS,ENV,ccall,cwrap,UTF8ToString,stringToNewUTF8,setValue
CMD ["sh", "-c", "cp /out/* /output/"]
