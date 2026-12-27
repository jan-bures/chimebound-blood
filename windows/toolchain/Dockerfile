# chimebound-wintools: Linux-hosted toolchain for building the Windows/MSIX
# distribution of Chimebound.
#
#   - mingw-w64 (x86_64-w64-mingw32-gcc / windres)   -> native launcher
#   - makemsix (microsoft/msix-packaging, PACK on)   -> makemsix pack / unpack
#   - osslsigncode (built from source)               -> Authenticode/MSIX signing
#   - openssl, python3, zip/unzip
#
# Build:  ../toolchain/build.sh   (tags chimebound-wintools)

ARG UBUNTU=ubuntu:22.04

# ---------------------------------------------------------------------------
# makemsix (needs CMake >= 3.29 -> install via pip; built with clang as the
# upstream linux toolchain file expects)
# ---------------------------------------------------------------------------
FROM ${UBUNTU} AS msix
ARG MSIX_COMMIT=25a65f5c1690930813bcc10cdf1d59fa865f2bb1
ARG CMAKE_VERSION=3.31.6
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        clang make curl ca-certificates libicu-dev zlib1g-dev python3 python3-pip \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install --no-cache-dir "cmake==${CMAKE_VERSION}"
WORKDIR /src
RUN curl -fsSL "https://codeload.github.com/microsoft/msix-packaging/tar.gz/${MSIX_COMMIT}" | tar xz \
    && mv msix-packaging-* msix-packaging
WORKDIR /src/msix-packaging
RUN MAKEFLAGS="-j$(nproc)" ./makelinux.sh --pack --skip-samples --skip-tests \
    && mkdir -p /out/bin /out/lib \
    && cp .vs/bin/makemsix /out/bin/ \
    && cp -a .vs/lib/libmsix.so* /out/lib/ \
    && echo "${MSIX_COMMIT}" > /out/MSIX_COMMIT

# ---------------------------------------------------------------------------
# osslsigncode (Ubuntu 22.04 ships 2.2 which lacks APPX/MSIX support)
# ---------------------------------------------------------------------------
FROM ${UBUNTU} AS osslsigncode
ARG OSSLSIGNCODE_TAG=2.16
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        build-essential cmake curl ca-certificates libssl-dev libcurl4-openssl-dev zlib1g-dev python3 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN curl -fsSL "https://github.com/mtrojnar/osslsigncode/archive/refs/tags/${OSSLSIGNCODE_TAG}.tar.gz" | tar xz \
    && cd osslsigncode-${OSSLSIGNCODE_TAG} \
    && cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/usr/local \
    && cmake --build build -j"$(nproc)" \
    && cmake --install build --prefix /out

# ---------------------------------------------------------------------------
# final image
# ---------------------------------------------------------------------------
FROM ${UBUNTU}
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        gcc-mingw-w64-x86-64 binutils-mingw-w64-x86-64 mingw-w64-x86-64-dev \
        libicu70 zlib1g libssl3 libcurl4 openssl ca-certificates \
        python3 zip unzip file xxd \
    && rm -rf /var/lib/apt/lists/*
COPY --from=msix /out/bin/makemsix /usr/local/bin/makemsix
COPY --from=msix /out/lib/ /usr/local/lib/
COPY --from=msix /out/MSIX_COMMIT /usr/local/share/msix-packaging.commit
COPY --from=osslsigncode /out/bin/osslsigncode /usr/local/bin/osslsigncode
RUN ldconfig \
    && x86_64-w64-mingw32-gcc --version | head -1 \
    && x86_64-w64-mingw32-windres --version | head -1 \
    && osslsigncode --version | head -1 \
    && (makemsix 2>&1 || true) | head -3
WORKDIR /work
