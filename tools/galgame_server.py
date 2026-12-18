#!/usr/bin/env python3
"""把 AnimaVN 的后端和打包好的前端跑在同一个回环端口上。

dsh-dania-voice 的 galgame 入口会用 AnimaVN 的 Python 启动它：

    python scripts/galgame_server.py --root F:\\dsh-downloads\\AnimaVN --port 5181

接口在 /api 下面（AnimaVN 自己的路由），其余路径交给 frontend/dist，
和 AnimaVN 整合包里的 launcher/server.py 是同一个做法。
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path


def main() -> int:
    ap = argparse.ArgumentParser(description="AnimaVN 后端 + 游戏页面")
    ap.add_argument("--root", required=True, help="AnimaVN 仓库根目录")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=5181)
    args = ap.parse_args()

    root = Path(args.root).expanduser().resolve()
    backend = root / "AnimaBackend"
    web = root / "frontend" / "dist"
    if not (backend / "app" / "main.py").is_file():
        print(f"找不到 AnimaVN 后端：{backend / 'app' / 'main.py'}", file=sys.stderr)
        return 1
    if not (web / "index.html").is_file():
        print(f"找不到前端构建产物：{web / 'index.html'}（先在 frontend 里 npm run build）", file=sys.stderr)
        return 1

    # 配置锚定在 AnimaBackend，工作目录设过去让 .env / data 都能被找到
    os.chdir(backend)
    sys.path.insert(0, str(backend))

    import uvicorn
    from fastapi.staticfiles import StaticFiles

    from app.main import app

    # 先注册的 /api 路由优先，挂到 / 的静态目录兜住剩下所有路径
    app.mount("/", StaticFiles(directory=str(web), html=True), name="web")
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")
    return 0


if __name__ == "__main__":
    sys.exit(main())
