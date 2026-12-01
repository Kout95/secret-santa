# Sous le sapin — commandes de développement.
# Le site est statique : aucune étape de build, rien à installer à part Node pour les tests.

NODE_VERSION ?= 26
NVM_DIR ?= $(HOME)/.nvm
PORT ?= 8000

# Node choisi via nvm s'il est disponible, sinon celui du PATH.
NODE ?= $(shell bash -c '. "$(NVM_DIR)/nvm.sh" >/dev/null 2>&1 && nvm which $(NODE_VERSION) 2>/dev/null' || command -v node)

ALPINE_VERSION := 3.14.9
ALPINE_FILE := vendor/alpine-$(ALPINE_VERSION).min.js
ALPINE_URL := https://cdn.jsdelivr.net/npm/alpinejs@$(ALPINE_VERSION)/dist/cdn.min.js
ALPINE_SHA256 := 3ed1eed252488921df65e363d6715deb04d7f92aaedb9e52199fdf73cb1e0ad3

SCREENSHOT_DIR ?= screenshots
SITE_DIR ?= _site
SITE_FILES := index.html tirage.html theme-init.js app.js decor.js draw.js styles.css vendor partage pere-noel.webp sons

.DEFAULT_GOAL := help
.PHONY: help setup doctor dev test test-unit test-browser screenshots partage site vendor clean

help: ## Affiche cette aide
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  \033[1m%-14s\033[0m %s\n", $$1, $$2}'

setup: ## Installe Node $(NODE_VERSION) avec nvm, puis vérifie l'environnement
	@if [ -s "$(NVM_DIR)/nvm.sh" ]; then \
		bash -c '. "$(NVM_DIR)/nvm.sh" && nvm install $(NODE_VERSION)'; \
	else \
		echo "nvm introuvable dans $(NVM_DIR) : installez Node $(NODE_VERSION) vous-même."; \
	fi
	@$(MAKE) --no-print-directory doctor

doctor: ## Vérifie Node, Chrome et l'intégrité d'Alpine et des polices
	@test -n "$(NODE)" || { echo "✗ Node introuvable (lancez make setup)"; exit 1; }
	@echo "✓ Node $$($(NODE) --version) ($(NODE))"
	@$(NODE) -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' \
		|| { echo "✗ Node ≥ 22 requis pour les tests navigateur"; exit 1; }
	@for c in "$$CHROME_PATH" /usr/bin/google-chrome /usr/bin/google-chrome-stable /usr/bin/chromium /usr/bin/chromium-browser; do \
		if [ -n "$$c" ] && [ -x "$$c" ]; then echo "✓ Chrome : $$c"; exit 0; fi; \
	done; echo "! Chrome introuvable : les tests navigateur seront ignorés (CHROME_PATH=… pour l'indiquer)"
	@echo "$(ALPINE_SHA256)  $(ALPINE_FILE)" | sha256sum -c --quiet - && echo "✓ $(ALPINE_FILE) intact"
	@cd vendor/fonts && sha256sum -c --quiet SHA256SUMS && echo "✓ vendor/fonts/ intact"

dev: ## Sert le site sur http://127.0.0.1:$(PORT)/
	@$(NODE) scripts/serve.js $(PORT)

test: ## Lance tous les tests (logique du tirage et pages dans Chrome headless)
	@$(NODE) --test

test-unit: ## Tests de draw.js seulement
	@$(NODE) --test test/draw.test.js

test-browser: ## Tests des pages dans Chrome headless seulement
	@$(NODE) --test test/pages.test.js

screenshots: ## Tests navigateur + captures d'écran dans $(SCREENSHOT_DIR)/
	@SCREENSHOT_DIR="$(abspath $(SCREENSHOT_DIR))" $(NODE) --test test/pages.test.js
	@echo "Captures dans $(SCREENSHOT_DIR)/"

partage: ## Régénère les images d'aperçu pour les réseaux sociaux dans partage/
	@$(NODE) scripts/partage.js

site: ## Rassemble les fichiers publiés dans $(SITE_DIR)/ (sans tests ni outils)
	@rm -rf "$(SITE_DIR)" && mkdir -p "$(SITE_DIR)"
	@cp -R $(SITE_FILES) "$(SITE_DIR)/"
	@echo "✓ $(SITE_DIR)/ prêt : $$(ls "$(SITE_DIR)" | tr '\n' ' ')"

vendor: ## Retélécharge Alpine $(ALPINE_VERSION) et vérifie son empreinte
	@mkdir -p vendor
	@curl -fsSL -o "$(ALPINE_FILE).tmp" "$(ALPINE_URL)"
	@echo "$(ALPINE_SHA256)  $(ALPINE_FILE).tmp" | sha256sum -c --quiet - \
		|| { rm -f "$(ALPINE_FILE).tmp"; echo "✗ empreinte inattendue, fichier rejeté"; exit 1; }
	@mv "$(ALPINE_FILE).tmp" "$(ALPINE_FILE)" && echo "✓ $(ALPINE_FILE)"

clean: ## Supprime les captures d'écran et le dossier publié
	@rm -rf "$(SCREENSHOT_DIR)" "$(SITE_DIR)"
