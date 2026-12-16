#!/bin/bash
# Copies the repo files the tools read (REF packs, styles, engine, synth) to .cache/repo, so that an
# agent sandboxed to this folder can run render.mjs / compare.py with CSF_REPO_ROOT=.cache/repo
set -e; cd "$(dirname "$0")/.."; R=..; M=.cache/repo; rm -rf $M; mkdir -p $M/public/soundfonts $M/public/data $M/node_modules
cp -r $R/public/soundfonts/packs-v1 $M/public/soundfonts/; cp -r $R/public/styles-native $M/public/
cp $R/public/libfluidsynth-2.4.6-with-libsndfile.js $M/public/; cp $R/public/data/jazz-standards.json $M/public/data/
cp -r $R/scripts $R/src $M/; cp $R/package.json $M/; cp -r $R/node_modules/js-synthesizer $M/node_modules/
