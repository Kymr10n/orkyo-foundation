FROM quay.io/keycloak/keycloak:26.8.2-3@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3
# The image tag prefix (<major>.<minor>-orkyo-) is derived from this FROM line by
# scripts/ci/kc-version.sh. A change here starts a new tag line, and the first release
# on that line must build an image from a commit that touches keycloak/**. The same
# holds for a new Orkyo major (the -orkyo-<major> tag): 1.0.0 was the first release on
# the -orkyo-1 line, and 2.0.1 is the first on the -orkyo-2 line (2.0.0 published its
# packages but no image, because nothing under keycloak/** had changed), so this comment
# exists to build the image. A release that opens a major line must touch this directory.

# Bake the complete Orkyo theme into the image.
# All theme files (templates, CSS, messages, theme.properties) live here in foundation.
# Infra does FROM this image with zero mutation.
COPY themes/orkyo /opt/keycloak/themes/orkyo

# Pre-build the server so startup uses --optimized (no rebuild on container start)
ENV KC_HEALTH_ENABLED=true \
    KC_FEATURES=recovery-codes \
    KC_DB=postgres
RUN /opt/keycloak/bin/kc.sh build
