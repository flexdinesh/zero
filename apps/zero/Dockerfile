# The zero CLI image, ghcr.io/flexdinesh/zero (decision 0125): the release
# archives' static binary and notices on distroless, nothing compiled here. The
# build context holds them in <os>/<arch>/ per platform, extracted from the
# archives (.github/workflows/build.yml).
FROM gcr.io/distroless/static:nonroot

LABEL org.opencontainers.image.licenses=MIT

ARG TARGETPLATFORM
COPY --chmod=0755 ${TARGETPLATFORM}/zero /zero
# Beside the notices of the base image's own packages.
COPY --chmod=0644 ${TARGETPLATFORM}/LICENSE ${TARGETPLATFORM}/THIRD_PARTY_NOTICES.txt /usr/share/doc/zero/

# Any --user can write its cache and config here; a uid with no passwd entry
# would otherwise get HOME=/.
ENV HOME=/tmp
WORKDIR /src
EXPOSE 7971

ENTRYPOINT ["/zero"]
CMD ["browser", "--host", "0.0.0.0", "--port", "7971", "--no-open", "."]
