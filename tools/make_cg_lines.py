"""为开机 CG 生成线稿与 8 组笔触（流程同 dsh-mornye 的 5.2 节）。

用法：
  python make_cg_lines.py <原图> <输出目录> <名字> <脸部x比例> <脸部y比例> [保留比例=0.035]

输出：
  <名字>.webp            正片（quality 85，原尺寸）
  <名字>-lines.png       完整线稿（宽 1920，等比例）
  <名字>-lines-s0..7.webp  按离脸距离分成 8 组的笔触
颜色无所谓（插件里用 CSS 遮罩重新上色），只要线条不透明、背景透明。
"""
import sys
import numpy as np
from PIL import Image, ImageFilter


def crop_black_bars(im, thresh=12):
    a = np.asarray(im.convert('L'), dtype=np.float32)
    rows = np.where(a.mean(axis=1) > thresh)[0]
    if rows.size == 0:
        return im
    return im.crop((0, int(rows[0]), im.width, int(rows[-1]) + 1))


def sobel(g):
    p = np.pad(g, 1, mode='edge')
    gx = (p[:-2, 2:] + 2 * p[1:-1, 2:] + p[2:, 2:]) - (p[:-2, :-2] + 2 * p[1:-1, :-2] + p[2:, :-2])
    gy = (p[2:, :-2] + 2 * p[2:, 1:-1] + p[2:, 2:]) - (p[:-2, :-2] + 2 * p[:-2, 1:-1] + p[:-2, 2:])
    return np.hypot(gx, gy)


def main():
    src, out_dir, name, fx, fy = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4]), float(sys.argv[5])
    keep = float(sys.argv[6]) if len(sys.argv) > 6 else 0.035
    im = crop_black_bars(Image.open(src).convert('RGB'))
    im.save(f'{out_dir}/{name}.webp', quality=85, method=6)

    w = 1920
    h = round(im.height * w / im.width)
    big = im.resize((w, h), Image.LANCZOS)
    g = np.asarray(big.convert('L').filter(ImageFilter.GaussianBlur(1.2)), dtype=np.float32)
    mag = sobel(g)
    thr = np.quantile(mag, 1 - keep)
    on = mag >= thr
    # 线条强度做成柔和的 alpha，避免锯齿
    alpha = np.clip((mag - thr) / (mag.max() - thr + 1e-6) * 3 + 0.55, 0, 1) * 240
    alpha = np.where(on, alpha, 0).astype(np.uint8)

    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[..., 0], rgba[..., 1], rgba[..., 2] = 255, 214, 150
    rgba[..., 3] = alpha
    Image.fromarray(rgba, 'RGBA').save(f'{out_dir}/{name}-lines.png', optimize=True)

    yy, xx = np.mgrid[0:h, 0:w]
    cx, cy = fx * w, fy * h
    d = np.hypot(xx - cx, yy - cy)
    # 用线条像素的距离分布来归一化，脸靠边时 8 组也能分得均匀
    R = float(np.quantile(d[on], 0.98))
    rng = np.random.default_rng(5115)
    group = np.clip(np.floor(d / R * 8 + rng.uniform(-0.8, 0.8, size=d.shape)), 0, 7).astype(np.int8)
    for k in range(8):
        part = rgba.copy()
        part[..., 3] = np.where(group == k, alpha, 0)
        Image.fromarray(part, 'RGBA').save(f'{out_dir}/{name}-lines-s{k}.webp', quality=90, method=6)
        print(f's{k}: {(part[..., 3] > 0).sum()} px')
    print('size', im.size, '->', (w, h))


if __name__ == '__main__':
    main()
