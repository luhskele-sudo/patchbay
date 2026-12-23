/* A thin layer over libwebp, libheif and libavif, so the rest of Patchbay only deals in plain RGBA. */
#include <avif/avif.h>
#include <libheif/heif.h>
#include <setjmp.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <jpeglib.h>
#include <webp/encode.h>
#include <webp/mux.h>

typedef struct {
    uint8_t *px; int w, h, alpha, frames, orient, ms;
    uint8_t *icc; size_t icc_n; uint8_t *exif; size_t exif_n;
} pb_pic;
typedef struct { const uint8_t *icc; size_t icc_n; const uint8_t *exif; size_t exif_n; } pb_meta;

void pb_free(void *p) { free(p); }
static uint8_t *copy(const void *p, size_t n) { uint8_t *o = n ? malloc(n) : NULL; if (o) memcpy(o, p, n); return o; }
static int give(const uint8_t *p, size_t n, uint8_t **out, size_t *out_n) { *out = copy(p, n); *out_n = n; return *out != NULL; }

/* ---------------------------------------------------------------- WebP */
int pb_webp_encode(const uint8_t *px, int w, int h, int alpha, int q, const pb_meta *m, uint8_t **out, size_t *out_n) {
    WebPConfig c; WebPPicture p; WebPMemoryWriter wr; int ok = 0;
    if (!WebPConfigInit(&c) || !WebPPictureInit(&p)) return 0;
    c.quality = (float)q; c.method = 4; c.lossless = q == 100; c.thread_level = 1;
    if (!WebPValidateConfig(&c)) return 0;
    p.use_argb = 1; p.width = w; p.height = h;
    WebPMemoryWriterInit(&wr); p.writer = WebPMemoryWrite; p.custom_ptr = &wr;
    if ((alpha ? WebPPictureImportRGBA(&p, px, w * 4) : WebPPictureImportRGBX(&p, px, w * 4)) && WebPEncode(&c, &p)) {
        if (m->icc_n || m->exif_n) {
            WebPData d = {wr.mem, wr.size}, o = {0};
            WebPMux *x = WebPMuxCreate(&d, 0);
            if (x) {
                WebPData icc = {m->icc, m->icc_n}, ex = {m->exif, m->exif_n};
                if (m->icc_n) WebPMuxSetChunk(x, "ICCP", &icc, 1);
                if (m->exif_n) WebPMuxSetChunk(x, "EXIF", &ex, 1);
                if (WebPMuxAssemble(x, &o) == WEBP_MUX_OK) { ok = give(o.bytes, o.size, out, out_n); WebPDataClear(&o); }
                WebPMuxDelete(x);
            }
        }
        if (!ok) ok = give(wr.mem, wr.size, out, out_n);
    }
    WebPMemoryWriterClear(&wr); WebPPictureFree(&p);
    return ok;
}
void *pb_webp_anim_new(int w, int h) {
    WebPAnimEncoderOptions o;
    if (!WebPAnimEncoderOptionsInit(&o)) return NULL;
    return WebPAnimEncoderNew(w, h, &o);
}
int pb_webp_anim_add(void *e, const uint8_t *px, int w, int h, int at_ms, int q) {
    WebPConfig c; WebPPicture p; int ok = 0;
    if (!WebPConfigInit(&c) || !WebPPictureInit(&p)) return 0;
    c.quality = (float)q; c.method = 4; c.thread_level = 1;
    p.use_argb = 1; p.width = w; p.height = h;
    if (WebPPictureImportRGBA(&p, px, w * 4)) ok = WebPAnimEncoderAdd(e, &p, at_ms, &c);
    WebPPictureFree(&p);
    return ok;
}
int pb_webp_anim_end(void *e, int at_ms, uint8_t **out, size_t *out_n) {
    WebPData d; int ok = 0;
    WebPDataInit(&d);
    if (out && WebPAnimEncoderAdd(e, NULL, at_ms, NULL) && WebPAnimEncoderAssemble(e, &d)) ok = give(d.bytes, d.size, out, out_n);
    WebPDataClear(&d); WebPAnimEncoderDelete(e);
    return ok;
}

/* ---------------------------------------------------------------- HEIC */
int pb_heif_decode(const uint8_t *d, size_t n, int pixels, pb_pic *o) {
    struct heif_context *c = heif_context_alloc(); struct heif_image_handle *h = NULL; struct heif_image *im = NULL; int ok = 0;
    memset(o, 0, sizeof *o); o->orient = 1; o->frames = 1;
    if (heif_context_read_from_memory_without_copy(c, d, n, NULL).code == heif_error_Ok && heif_context_get_primary_image_handle(c, &h).code == heif_error_Ok) {
        o->w = heif_image_handle_get_width(h); o->h = heif_image_handle_get_height(h); o->alpha = heif_image_handle_has_alpha_channel(h); ok = 1;
        if (pixels) {
            ok = 0;
            size_t cn = heif_image_handle_get_raw_color_profile_size(h);
            if (cn && (o->icc = malloc(cn))) { if (heif_image_handle_get_raw_color_profile(h, o->icc).code == heif_error_Ok) o->icc_n = cn; }
            heif_item_id id;
            if (heif_image_handle_get_list_of_metadata_block_IDs(h, "Exif", &id, 1) == 1) {
                size_t en = heif_image_handle_get_metadata_size(h, id); uint8_t *e = malloc(en + 1);
                if (e && en > 10 && heif_image_handle_get_metadata(h, id, e).code == heif_error_Ok) {
                    size_t skip = 4 + (((size_t)e[0] << 24) | (e[1] << 16) | (e[2] << 8) | e[3]);
                    if (skip < en) { o->exif = copy(e + skip, en - skip); o->exif_n = en - skip; }
                }
                free(e);
            }
            if (heif_decode_image(h, &im, heif_colorspace_RGB, heif_chroma_interleaved_RGBA, NULL).code == heif_error_Ok) {
                int st; const uint8_t *p = heif_image_get_plane_readonly(im, heif_channel_interleaved, &st);
                o->w = heif_image_get_width(im, heif_channel_interleaved); o->h = heif_image_get_height(im, heif_channel_interleaved);
                if (p && (o->px = malloc((size_t)o->w * o->h * 4))) { for (int y = 0; y < o->h; y++) memcpy(o->px + (size_t)y * o->w * 4, p + (size_t)y * st, (size_t)o->w * 4); ok = 1; }
            }
        }
    }
    if (im) heif_image_release(im);
    if (h) heif_image_handle_release(h);
    heif_context_free(c);
    return ok;
}
struct sink { uint8_t *d; size_t n; };
static struct heif_error drain(struct heif_context *c, const void *d, size_t n, void *u) {
    struct sink *s = u; struct heif_error e = {heif_error_Ok, heif_suberror_Unspecified, ""};
    (void)c; s->d = copy(d, n); s->n = n; return e;
}
int pb_heif_encode(const uint8_t *px, int w, int h, int alpha, int q, const pb_meta *m, uint8_t **out, size_t *out_n) {
    struct heif_context *c = heif_context_alloc(); struct heif_encoder *e = NULL; struct heif_image *im = NULL; struct heif_image_handle *hd = NULL; struct sink s = {0}; int ok = 0, st;
    if (heif_context_get_encoder_for_format(c, heif_compression_HEVC, &e).code == heif_error_Ok
        && heif_image_create(w, h, heif_colorspace_RGB, alpha ? heif_chroma_interleaved_RGBA : heif_chroma_interleaved_RGB, &im).code == heif_error_Ok
        && heif_image_add_plane(im, heif_channel_interleaved, w, h, 8).code == heif_error_Ok) {
        uint8_t *p = heif_image_get_plane(im, heif_channel_interleaved, &st);
        for (int y = 0; y < h; y++) {
            const uint8_t *a = px + (size_t)y * w * 4; uint8_t *b = p + (size_t)y * st;
            if (alpha) memcpy(b, a, (size_t)w * 4); else for (int x = 0; x < w; x++, a += 4, b += 3) { b[0] = a[0]; b[1] = a[1]; b[2] = a[2]; }
        }
        if (m->icc_n) heif_image_set_raw_color_profile(im, "prof", m->icc, m->icc_n);
        if (q >= 100) { heif_encoder_set_lossless(e, 1); heif_encoder_set_parameter_string(e, "chroma", "444"); } else heif_encoder_set_lossy_quality(e, q);
        if (heif_context_encode_image(c, im, e, NULL, &hd).code == heif_error_Ok) {
            if (m->exif_n) heif_context_add_exif_metadata(c, hd, m->exif, (int)m->exif_n);
            struct heif_writer wr = {1, drain};
            if (heif_context_write(c, &wr, &s).code == heif_error_Ok && s.d) { *out = s.d; *out_n = s.n; ok = 1; }
        }
    }
    if (hd) heif_image_handle_release(hd);
    if (im) heif_image_release(im);
    if (e) heif_encoder_release(e);
    heif_context_free(c);
    return ok;
}

/* ---------------------------------------------------------------- AVIF */
int pb_avif_decode(const uint8_t *d, size_t n, int pixels, int nth, int threads, pb_pic *o) {
    avifDecoder *c = avifDecoderCreate(); int ok = 0;
    memset(o, 0, sizeof *o); o->orient = 1;
    c->maxThreads = threads; c->strictFlags = AVIF_STRICT_DISABLED;
    if (avifDecoderSetIOMemory(c, d, n) == AVIF_RESULT_OK && avifDecoderParse(c) == AVIF_RESULT_OK) {
        avifImage *i = c->image;
        o->w = i->width; o->h = i->height; o->alpha = c->alphaPresent; o->frames = c->imageCount; ok = 1;
        int r = (i->transformFlags & AVIF_TRANSFORM_IROT) ? i->irot.angle & 3 : 0, mi = (i->transformFlags & AVIF_TRANSFORM_IMIR) ? 1 + i->imir.axis : 0;
        static const int plain[4] = {1, 8, 3, 6}, topdown[4] = {4, 7, 2, 5}, sideways[4] = {2, 5, 4, 7};
        o->orient = mi == 0 ? plain[r] : mi == 1 ? topdown[r] : sideways[r];
        if (pixels) {
            ok = 0;
            if (avifDecoderNthImage(c, nth) == AVIF_RESULT_OK) {
                avifRGBImage g; avifRGBImageSetDefaults(&g, i);
                g.format = AVIF_RGB_FORMAT_RGBA; g.depth = 8; g.maxThreads = threads; g.rowBytes = i->width * 4;
                o->ms = (int)(c->imageTiming.duration * 1000 + .5);
                if ((o->px = malloc((size_t)i->width * i->height * 4))) { g.pixels = o->px; ok = avifImageYUVToRGB(i, &g) == AVIF_RESULT_OK; }
                o->icc = copy(i->icc.data, i->icc.size); o->icc_n = i->icc.size; o->exif = copy(i->exif.data, i->exif.size); o->exif_n = i->exif.size;
            }
        }
    }
    avifDecoderDestroy(c);
    return ok;
}
int pb_avif_encode(const uint8_t *px, int w, int h, int alpha, int q, int threads, const pb_meta *m, uint8_t **out, size_t *out_n) {
    avifImage *i = avifImageCreate(w, h, 8, AVIF_PIXEL_FORMAT_YUV420); avifEncoder *e = avifEncoderCreate(); avifRWData o = AVIF_DATA_EMPTY; avifRGBImage g; int ok = 0;
    i->yuvRange = AVIF_RANGE_FULL; i->matrixCoefficients = AVIF_MATRIX_COEFFICIENTS_BT601;
    i->colorPrimaries = m->icc_n ? AVIF_COLOR_PRIMARIES_UNSPECIFIED : AVIF_COLOR_PRIMARIES_BT709; i->transferCharacteristics = m->icc_n ? AVIF_TRANSFER_CHARACTERISTICS_UNSPECIFIED : AVIF_TRANSFER_CHARACTERISTICS_SRGB;
    if (m->icc_n) avifImageSetProfileICC(i, m->icc, m->icc_n);
    if (m->exif_n) avifImageSetMetadataExif(i, m->exif, m->exif_n);
    avifRGBImageSetDefaults(&g, i);
    g.format = AVIF_RGB_FORMAT_RGBA; g.depth = 8; g.ignoreAlpha = !alpha; g.pixels = (uint8_t *)px; g.rowBytes = w * 4;
    e->quality = q; e->qualityAlpha = q; e->speed = 6; e->maxThreads = threads; e->autoTiling = AVIF_TRUE;
    if (avifImageRGBToYUV(i, &g) == AVIF_RESULT_OK && avifEncoderWrite(e, i, &o) == AVIF_RESULT_OK) ok = give(o.data, o.size, out, out_n);
    avifRWDataFree(&o); avifEncoderDestroy(e); avifImageDestroy(i);
    return ok;
}

/* ---------------------------------------------------------------- JPEG */
typedef struct { struct jpeg_error_mgr m; jmp_buf back; } pb_jerr;
static void pb_jfail(j_common_ptr c) { longjmp(((pb_jerr *)c->err)->back, 1); }
static void pb_jquiet(j_common_ptr c) { (void)c; }
int pb_jpeg_encode(const uint8_t *rgb, int w, int h, int q, int full, const pb_meta *m, uint8_t **out, size_t *out_n) {
    struct jpeg_compress_struct c; pb_jerr e; unsigned char *buf = NULL; unsigned long n = 0; int ok;
    c.err = jpeg_std_error(&e.m); e.m.error_exit = pb_jfail; e.m.output_message = pb_jquiet;
    if (setjmp(e.back)) { jpeg_destroy_compress(&c); free(buf); return 0; }
    jpeg_create_compress(&c);
    jpeg_mem_dest(&c, &buf, &n);
    c.image_width = w; c.image_height = h; c.input_components = 3; c.in_color_space = JCS_RGB;
    jpeg_set_defaults(&c);
    jpeg_set_quality(&c, q, TRUE);
    c.optimize_coding = TRUE;
    c.comp_info[0].h_samp_factor = c.comp_info[0].v_samp_factor = full ? 1 : 2;
    jpeg_simple_progression(&c);
    jpeg_start_compress(&c, TRUE);
    if (m->exif_n && m->exif_n < 65500) {
        uint8_t *x = malloc(m->exif_n + 6);
        if (x) { memcpy(x, "Exif\0\0", 6); memcpy(x + 6, m->exif, m->exif_n); jpeg_write_marker(&c, JPEG_APP0 + 1, x, (unsigned)m->exif_n + 6); free(x); }
    }
    if (m->icc_n) jpeg_write_icc_profile(&c, m->icc, (unsigned)m->icc_n);
    while (c.next_scanline < c.image_height) { JSAMPROW r = (JSAMPROW)(rgb + (size_t)c.next_scanline * w * 3); jpeg_write_scanlines(&c, &r, 1); }
    jpeg_finish_compress(&c);
    jpeg_destroy_compress(&c);
    ok = give(buf, n, out, out_n);
    free(buf);
    return ok;
}
