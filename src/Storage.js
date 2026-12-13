import { get, set } from 'idb-keyval';

import firebase from 'firebase/app';
import 'firebase/firestore';
import { API_TYPES, trackCall } from './dev/apiTracker.js';

// import { cleanUpInternalTags, gzipCompress } from './utils/geojsonUtils.js'
import { cleanUpInternalTags } from './utils/geojsonUtils.js';
import { slugify, sizeOf } from './utils/utils.js';
import { stringify, parse } from 'zipson';

import { osmi18n } from './osmi18n';

import { IS_PROD, DISABLE_LOCAL_STORAGE } from './config/constants.js';

const DEFAULT_CITIES_COLLECTION = IS_PROD ? 'cities' : 'cities-dev';

/** Firestore allows enablePersistence only once per app instance. */
let firestorePersistenceInitStarted = false;

const firebaseConfig = {
  apiKey: 'AIzaSyDUbMY3UuyJ9vVVBblhUR9L1B3TV6a3eRU',
  authDomain: 'ciclomapa-app.firebaseapp.com',
  databaseURL: 'https://ciclomapa-app.firebaseio.com',
  projectId: 'ciclomapa-app',
  storageBucket: 'ciclomapa-app.appspot.com',
  messagingSenderId: '377722964538',
  appId: '1:377722964538:web:bc0fada0b3db0587514303',
};

class Storage {
  db;
  dataBuffer;

  // Constants for new chunking strategy
  static MAX_DOCUMENT_SIZE = 800 * 1024; // 800KB to stay under Firestore's 1MB limit
  static ESTIMATED_OVERHEAD = 1000; // bytes for Firestore metadata

  constructor() {
    if (!firebase.apps.length) {
      firebase.initializeApp({
        apiKey: firebaseConfig.apiKey,
        authDomain: firebaseConfig.authDomain,
        projectId: firebaseConfig.projectId,
      });
    }

    this.db = firebase.firestore();
    if (!firestorePersistenceInitStarted) {
      firestorePersistenceInitStarted = true;
      void this.db.enablePersistence({ synchronizeTabs: true }).catch((err) => {
        if (err.code === 'failed-precondition') {
          console.warn('[Firestore] Persistence unavailable: multiple tabs open');
        } else if (err.code === 'unimplemented') {
          console.warn('[Firestore] Persistence not supported by this browser');
        }
      });
    }
  }

  /**
   * Answers "which city is this in storage?": one stable id for a given place so offline and cloud
   * reads/writes stay aligned when the geocoder label varies (accents, casing, punctuation).
   *
   * Pass a custom key only when the stored id must not be derived from the visible city name
   * (`options.storageKey` on `save`/`load`, chunking helpers, etc.). Falsy input returns `''`.
   *
   * @param {*} storageKeyOrName
   * @returns {string}
   */
  normalizeStorageKey(storageKeyOrName) {
    if (!storageKeyOrName) return '';
    return slugify(String(storageKeyOrName));
  }

  getAllCitiesDocs() {
    /**
     * WARNING: EXPENSIVE / INTERNAL-ONLY.
     *
     * Collection query over `cities` (root parts only: `part == ''`). Can return many documents.
     * For debugging/tooling only, not user-facing hot paths. Prefer `.doc(slug).get()` when you
     * already know the city slug.
     */
    return new Promise((resolve) => {
      this.db
        .collection(DEFAULT_CITIES_COLLECTION)
        .where('part', '==', '')
        .get()
        .then((querySnapshot) => {
          console.debug('[Firestore] Documents found:');
          querySnapshot.forEach((doc) => {
            console.debug('• ' + doc.id, ' => ', doc.data());
          });

          resolve(querySnapshot);
        });
    });
  }

  getAllCitiesStats() {
    /**
     * WARNING: EXPENSIVE / INTERNAL-ONLY.
     *
     * This performs a collection-wide query over Firestore `stats` and can return hundreds+
     * of documents. It should ONLY be used for internal testing/debugging (e.g. console
     * inspection), never for user-facing UI flows.
     *
     * Prefer fetching specific city stats docs by id (slug) via `getCityStatsDoc()`.
     */
    return new Promise((resolve) => {
      this.db
        .collection('stats')
        .where('lengths.ciclovia', '>=', 0)
        .get()
        .then((querySnapshot) => {
          console.debug('[Firestore] Documents found:');

          let docs = [];
          querySnapshot.forEach((doc) => {
            let di = doc.data().lengths;
            if (di && doc.id) {
              di.total = di['ciclovia'];
              di.total += di['ciclorrota'];
              di.total += di['ciclofaixa'];
              di.total += di['calcada-compartilhada'];

              console.debug(doc.id);
              docs[doc.id] = di;
            }
          });
          console.log(docs);
          console.table(docs);

          resolve(querySnapshot);
        });
    });
  }

  /**
   * Fetch one city stats doc from Firestore `stats`.
   *
   * @param {string} statsDocId Firestore document id (usually `slugify(areaLabel)`).
   * @returns {Promise<object|null>} doc data (`{ lengths: ... }`) or null if missing.
   */
  async getCityStatsDoc(statsDocId) {
    const id = String(statsDocId || '').trim();
    if (!id) return null;
    try {
      const doc = await this.db.collection('stats').doc(id).get();
      if (!doc.exists) return null;
      return doc.data() || null;
    } catch (e) {
      console.debug('[Storage] getCityStatsDoc failed:', id, e);
      return null;
    }
  }

  compressJson(_data) {
    // Deep object clone
    var data = JSON.parse(JSON.stringify(_data));
    let compressed;

    console.debug('JSON before compression: ', sizeOf(data));

    // @todo DOESNT WORK because Mapbox needs the OSM tags to render the layers
    // Minimize size by cleaning clearing OSM tags
    // cleanUpOSMTags(data);

    // I think it's not needed sincee stringify already does it?
    // Compress with gzip
    // compressed = gzipCompress(data);

    cleanUpInternalTags(data);

    compressed = stringify(data, { fullPrecisionFloats: true });

    console.debug('JSON after compression: ', sizeOf(compressed));

    return compressed;
  }

  saveGeoJSONToFirestore(name, jsonStr, lengths, part) {
    const now = new Date();
    let slug = this.normalizeStorageKey(name);

    if (!!part && part > 1) {
      slug += part;
    }

    return this.db
      .collection(DEFAULT_CITIES_COLLECTION)
      .doc(slug)
      .set({
        name: name,
        geoJson: jsonStr,
        updatedAt: now,
        lengths: lengths,
        part: part || '',
      });
  }

  saveStatsToFirestore(name, lengths) {
    let slug = this.normalizeStorageKey(name);

    return this.db.collection('stats').doc(slug).set({
      lengths: lengths,
    });
  }

  async resolveLengthsForSave(slug, lengths, options = {}) {
    if (Object.keys(lengths).length > 0) {
      return lengths;
    }
    if (options.invalidateLengths) {
      return lengths;
    }

    const newAreaId = options.queryAreaId;
    let existingAreaId;

    try {
      const metadataDoc = await this.db
        .collection(DEFAULT_CITIES_COLLECTION)
        .doc(`${slug}_metadata`)
        .get();
      const existingMeta = metadataDoc.exists ? metadataDoc.data() : null;
      existingAreaId = existingMeta?.queryAreaId;
      if (newAreaId != null && existingAreaId !== newAreaId) {
        return lengths;
      }
      const existing = existingMeta?.lengths;
      if (existing && Object.keys(existing).length > 0) {
        console.debug(`[Storage] Preserving existing metadata lengths for ${slug}`);
        return existing;
      }
    } catch (error) {
      console.debug(`[Storage] Could not read metadata lengths for ${slug}:`, error);
    }

    if (newAreaId != null && existingAreaId !== newAreaId) {
      return lengths;
    }

    const statsDoc = await this.getCityStatsDoc(slug);
    const existing = statsDoc?.lengths;
    if (existing && Object.keys(existing).length > 0) {
      console.debug(`[Storage] Preserving existing stats lengths for ${slug}`);
      return existing;
    }

    return lengths;
  }

  // Metadata only. Lets a caller check whether the stored roads changed since it loaded them.
  async getStoredUpdatedAt(storageKey) {
    const slug = this.normalizeStorageKey(storageKey);
    trackCall({ api: API_TYPES.FIREBASE_READ, details: slug });
    const metadataDoc = await this.db
      .collection(DEFAULT_CITIES_COLLECTION)
      .doc(`${slug}_metadata`)
      .get();
    return metadataDoc.exists ? (metadataDoc.data()?.updatedAt?.toDate?.() ?? null) : null;
  }

  async save(name, geoJson, lengths, options = {}) {
    trackCall({ api: API_TYPES.FIREBASE_WRITE, details: name });

    const now = options.updatedAt ? new Date(options.updatedAt) : new Date();
    const storageKey = this.normalizeStorageKey(options.storageKey || name);

    // Save to Local Storage
    const localRecord = {
      geoJson: geoJson,
      updatedAt: now,
    };
    if (options.queryAreaId != null) localRecord.queryAreaId = options.queryAreaId;
    if (options.classificationVersion != null) {
      localRecord.classificationVersion = options.classificationVersion;
    }
    set(storageKey, localRecord);

    try {
      console.debug(`[Firebase] Saving GeoJSON ${name} using new chunked format...`);

      const lengthsForMetadata = await this.resolveLengthsForSave(storageKey, lengths, options);
      const hasLengths = Object.keys(lengthsForMetadata).length > 0;

      if (Object.keys(lengths).length > 0) {
        await this.saveStatsToFirestore(storageKey, lengths);
        console.debug(`[Firebase] Lengths for ${name} saved successfully.`);
      } else if (!hasLengths && (options.invalidateLengths || options.queryAreaId != null)) {
        await this.saveStatsToFirestore(storageKey, {});
      }

      await this.saveWithChunking(
        name,
        geoJson,
        hasLengths ? lengthsForMetadata : null,
        storageKey,
        {
          updatedAt: now,
          queryAreaId: options.queryAreaId,
          classificationVersion: options.classificationVersion,
        }
      );
      console.debug(`[Firebase] GeoJSON ${name} saved successfully using new format.`);
    } catch (error) {
      console.error(`[Firebase] Error saving GeoJSON ${name}: `, error);
      throw error;
    }
  }

  printPOIsStats(geoJson) {
    if (!geoJson) {
      return;
    }

    let tagsCount = {};
    let valuesCount = {};

    geoJson.features.forEach((f) => {
      // Only POIs
      if (f.properties.shop || f.properties.amenity) {
        for (let k in f.properties) {
          const name = k;
          tagsCount[name] = tagsCount[name] === undefined ? 1 : tagsCount[name] + 1;

          const value = f.properties[k];
          valuesCount[value] = valuesCount[value] === undefined ? 1 : valuesCount[value] + 1;
        }
      }
    });

    let tagsTable = [];
    for (let t in tagsCount) {
      const t2 = osmi18n[t];
      if (tagsCount[t] > 1) {
        tagsTable.push({
          name: t,
          i18n: t2,
          count: tagsCount[t],
        });
      }
    }
    // console.table(tagsTable);

    let valuesTable = [];
    for (let t in valuesCount) {
      const t2 = osmi18n[t];
      if (valuesCount[t] > 1) {
        valuesTable.push({
          name: t,
          i18n: t2,
          count: valuesCount[t],
        });
      }
    }
    // console.table(valuesTable);
  }

  async saveWithChunking(name, geoJson, lengths, storageKeyOverride = null, persist = {}) {
    const compressed = this.compressJson(geoJson);
    const slug = this.normalizeStorageKey(storageKeyOverride || name);

    const chunks = this.createChunksByUtf8Bytes(compressed);

    console.debug(
      `[Storage] Splitting ${name} into ${chunks.length} chunks (${compressed.length} bytes total)`
    );

    const metadata = {
      name: name,
      totalChunks: chunks.length,
      totalSize: compressed.length,
      lengths: lengths,
      updatedAt: persist.updatedAt || new Date(),
      format: 'chunked_v1',
    };
    if (persist.queryAreaId != null) metadata.queryAreaId = persist.queryAreaId;
    if (persist.classificationVersion != null) {
      metadata.classificationVersion = persist.classificationVersion;
    }

    // Save metadata first
    await this.db.collection(DEFAULT_CITIES_COLLECTION).doc(`${slug}_metadata`).set(metadata);

    // Save chunks in parallel
    const chunkPromises = chunks.map((chunk, index) =>
      this.db
        .collection(DEFAULT_CITIES_COLLECTION)
        .doc(`${slug}_chunk_${index + 1}`)
        .set({
          data: chunk,
          chunkNumber: index + 1,
          totalChunks: chunks.length,
        })
    );

    await Promise.all(chunkPromises);

    // Clean up old format data if it exists
    await this.cleanupOldFormat(slug);

    console.debug(
      `[Storage] Successfully saved ${name} using new chunked format (${chunks.length} chunks)`
    );
  }

  createChunksByUtf8Bytes(data) {
    const maxBytes = Storage.MAX_DOCUMENT_SIZE - Storage.ESTIMATED_OVERHEAD;
    const bytes = new TextEncoder().encode(data);
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    const chunks = [];
    let offset = 0;
    while (offset < bytes.length) {
      let end = Math.min(offset + maxBytes, bytes.length);
      if (end < bytes.length) {
        while (end > offset && (bytes[end] & 0xc0) === 0x80) end--;
      }
      chunks.push(decoder.decode(bytes.subarray(offset, end)));
      offset = end;
    }
    return chunks;
  }

  async cleanupOldFormat(slugOrName) {
    const slug = this.normalizeStorageKey(slugOrName);

    // Delete old format documents
    const oldDocs = [
      slug, // Main document
      slug + '2', // Part 2
      slug + '3', // Part 3
      slug + '4', // Part 4
    ];

    const deletePromises = oldDocs.map((docId) =>
      this.db
        .collection(DEFAULT_CITIES_COLLECTION)
        .doc(docId)
        .delete()
        .catch((error) => {
          // Ignore errors if document doesn't exist
          console.debug(`[Storage] Could not delete old document ${docId}:`, error.message);
        })
    );

    await Promise.all(deletePromises);
    console.debug(`[Storage] Cleaned up old format documents for ${slug}`);
  }

  async tryLoadNewFormat(slug) {
    trackCall({ api: API_TYPES.FIREBASE_READ, details: slug });

    try {
      // Check if metadata document exists (indicates new format)
      const metadataDoc = await this.db
        .collection(DEFAULT_CITIES_COLLECTION)
        .doc(`${slug}_metadata`)
        .get();

      if (!metadataDoc.exists) {
        return null; // Old format
      }

      const metadata = metadataDoc.data();
      console.debug(
        `[Storage] Found new format metadata for ${slug}: ${metadata.totalChunks} chunks`
      );

      // Load all chunks in parallel
      const chunkPromises = [];
      for (let i = 1; i <= metadata.totalChunks; i++) {
        chunkPromises.push(this.loadChunk(slug, i));
      }

      const chunks = await Promise.all(chunkPromises);

      // Reassemble data
      const compressed = chunks.join('');
      const geoJson = this.decompressData(compressed);

      return {
        geoJson: geoJson,
        updatedAt: metadata.updatedAt.toDate(),
        lengths: metadata.lengths,
        queryAreaId: metadata.queryAreaId,
        classificationVersion: metadata.classificationVersion,
      };
    } catch (error) {
      console.debug(`[Storage] New format load failed for ${slug}:`, error);
      return null;
    }
  }

  async loadChunk(slug, chunkNumber) {
    const doc = await this.db
      .collection(DEFAULT_CITIES_COLLECTION)
      .doc(`${slug}_chunk_${chunkNumber}`)
      .get();

    if (!doc.exists) {
      throw new Error(`Chunk ${chunkNumber} not found for ${slug}`);
    }

    return doc.data().data;
  }

  decompressData(compressed) {
    try {
      return parse(compressed); // Zipson
    } catch (e) {
      // Fallback to JSON.parse for old data
      console.debug('[Storage] Zipson decompression failed, trying JSON.parse');
      return JSON.parse(compressed);
    }
  }

  getDataFromDB(slug, resolve, reject, part) {
    const slugWithPart = slug + (part || '');
    this.db
      .collection(DEFAULT_CITIES_COLLECTION)
      .doc(slugWithPart)
      .get()
      .then((doc) => {
        if (doc.exists) {
          let data = doc.data();

          console.debug('[Firebase] Retrieved document data:', data);

          if (!data.part || data.part === 1) {
            // Recursion iteration 0
            this.dataBuffer = {};
            this.dataBuffer.geoJson = data.geoJson;
            this.dataBuffer.updatedAt = data.updatedAt;
            this.dataBuffer.lengths = data.lengths;
            return this.getDataFromDB(slug, resolve, reject, 2);
          } else if (data.part >= 2) {
            // Recursion iteration n
            this.dataBuffer.geoJson += data.geoJson;
            return this.getDataFromDB(slug, resolve, reject, data.part + 1);
          }
        } else {
          console.debug('[Firebase] No document for: ', slugWithPart);

          // Check if recursion tail
          if (!!part) {
            let ret = {};
            ret.updatedAt = this.dataBuffer.updatedAt.toDate();
            ret.lengths = this.dataBuffer.lengths;

            try {
              ret.geoJson = parse(this.dataBuffer.geoJson);
            } catch (e) {
              // Retrocompatibility, for when we didn't use Zipson compression
              console.error(e);
              ret.geoJson = JSON.parse(this.dataBuffer.geoJson);
            }

            this.printPOIsStats(ret.geoJson);

            resolve(ret);
          } else {
            resolve();
          }
        }
      })
      .catch((error) => {
        console.error(`[Firebase] Error getting document: ${slug}`, error);
        reject(error);
      });
  }

  load(name, options = {}) {
    const storageKey = this.normalizeStorageKey(options.storageKey || name);
    const slug = storageKey;

    return new Promise((resolve, reject) => {
      if (!DISABLE_LOCAL_STORAGE) {
        get(storageKey).then((local) => {
          if (local) {
            resolve(local);
          } else {
            // Try new chunked format first, then fallback to old format
            this.tryLoadNewFormat(slug)
              .then((data) => {
                if (data) {
                  console.debug(`[Storage] Loaded ${name} using new chunked format`);
                  resolve(data);
                } else {
                  console.debug(`[Storage] Falling back to old format for ${name}`);
                  this.getDataFromDB(slug, resolve, reject);
                }
              })
              .catch((error) => {
                console.error(`[Storage] Error loading ${name}:`, error);
                reject(error);
              });
          }
        });
      } else {
        // Try new chunked format first, then fallback to old format
        this.tryLoadNewFormat(slug)
          .then((data) => {
            if (data) {
              console.debug(`[Storage] Loaded ${name} using new chunked format`);
              resolve(data);
            } else {
              console.debug(`[Storage] Falling back to old format for ${name}`);
              this.getDataFromDB(slug, resolve, reject);
            }
          })
          .catch((error) => {
            console.error(`[Storage] Error loading ${name}:`, error);
            reject(error);
          });
      }
    });
  }
}

export default Storage;
