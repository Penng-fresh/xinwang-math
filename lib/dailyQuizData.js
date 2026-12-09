// 初二同步每日基础练 · 题库与严格最简判分引擎（仅后端加载，交卷前标答与解析绝不下发）
// 第 1 周：二元一次方程（组）基础巩固（5 天 × 每天 6 题 = 30 题）

export const DAILY_PACKS = {
  "g8-eq-w1": {
    id: "g8-eq-w1",
    title: "初二每日基础练 · 二元一次方程（组）",
    subtitle: "每天 6 道 · 交卷即出对错与解析 · 漏做随时可补",
    days: [
      {
        day: 1,
        unlockDate: "2026-12-09",
        label: "第1天",
        dateLabel: "12/9",
        topic: "概念清雷与解的检验",
        questions: [
          {
            id: "d1_q1",
            type: "choice",
            tag: "二元一次方程定义",
            stem: "下列方程中，属于二元一次方程的是（　　）",
            options: [
              { key: "A", text: "$x + \\frac{1}{y} = 3$" },
              { key: "B", text: "$xy - 2 = 5$" },
              { key: "C", text: "$2x - 3y = 1$" },
              { key: "D", text: "$x^2 + y = 4$" },
            ],
            answer: "C",
            explanation:
              "二元一次方程必须同时满足：① 是整式方程（未知数不能在分母上，排除 A）；② 含两个未知数；③ 含未知数的项的次数都是 $1$（B 中 $xy$ 是二次项，D 中 $x^2$ 是二次项，均排除）。只有 C 符合定义。",
          },
          {
            id: "d1_q2",
            type: "choice",
            tag: "二元一次方程组识别",
            stem: "下列方程组中，属于二元一次方程组的是（　　）",
            options: [
              { key: "A", text: "$\\begin{cases} x + y = 2 \\\\ y + z = 3 \\end{cases}$" },
              { key: "B", text: "$\\begin{cases} x = 3 \\\\ x + 2y = 7 \\end{cases}$" },
              { key: "C", text: "$\\begin{cases} xy = 4 \\\\ x - y = 1 \\end{cases}$" },
              { key: "D", text: "$\\begin{cases} \\frac{1}{x} + y = 2 \\\\ x - y = 1 \\end{cases}$" },
            ],
            answer: "B",
            explanation:
              "二元一次方程组看的是**整个方程组**总共含两个未知数且都是整式一次方程，并不要求每个方程都同时出现 $x$ 和 $y$。A 有三个未知数 $x,y,z$；C 含二次项 $xy$；D 含分式 $\\frac{1}{x}$；只有 B 正确。",
          },
          {
            id: "d1_q3",
            type: "choice",
            tag: "移项变号表示",
            stem: "把二元一次方程 $3x - y = 5$ 变形为用含 $x$ 的式子表示 $y$，正确的是（　　）",
            options: [
              { key: "A", text: "$y = 5 - 3x$" },
              { key: "B", text: "$y = 3x + 5$" },
              { key: "C", text: "$y = 3x - 5$" },
              { key: "D", text: "$y = -3x - 5$" },
            ],
            answer: "C",
            explanation:
              "由 $3x - y = 5$，把 $-y$ 移到右边变 $+y$，把 $5$ 移到左边变 $-5$，得 $3x - 5 = y$，即 $y = 3x - 5$。注意跨等号移项必须变号。",
          },
          {
            id: "d1_q4",
            type: "choice",
            tag: "方程组的公共解",
            stem: "$\\begin{cases} x = 2 \\\\ y = 1 \\end{cases}$ 是下列哪个方程组的解？（　　）",
            options: [
              { key: "A", text: "$\\begin{cases} x + y = 3 \\\\ x - y = 2 \\end{cases}$" },
              { key: "B", text: "$\\begin{cases} x + y = 3 \\\\ 2x - y = 3 \\end{cases}$" },
              { key: "C", text: "$\\begin{cases} 2x + y = 4 \\\\ x - y = 1 \\end{cases}$" },
              { key: "D", text: "$\\begin{cases} x - 2y = 1 \\\\ x + y = 3 \\end{cases}$" },
            ],
            answer: "B",
            explanation:
              "方程组的解必须**同时满足两个方程**。把 $x=2, y=1$ 分别代入检验：A 中 $2-1=1\\ne 2$；B 中 $2+1=3$ 且 $2\\times 2-1=3$，两式都成立；C 中 $2\\times 2+1=5\\ne 4$；D 中 $2-2=0\\ne 1$。故选 B。",
          },
          {
            id: "d1_q5",
            type: "blank",
            tag: "指数为1且系数不为0",
            stem: "若方程 $(m - 2)x^{|m|-1} + 3y = 7$ 是关于 $x, y$ 的二元一次方程，则 $m =$ ____。",
            blanks: [
              { label: "m =", placeholder: "填最简数", answers: ["-2"], canonicalDisplay: "-2" },
            ],
            explanation:
              "由二元一次方程定义，必须同时满足两条：① 指数 $|m| - 1 = 1$，得 $m = 2$ 或 $m = -2$；② 系数 $m - 2 \\ne 0$，即 $m \\ne 2$。两条件合起来得 $m = -2$。最容易忘查「系数不为 0」。",
          },
          {
            id: "d1_q6",
            type: "blank",
            tag: "有解必代与整体代换",
            stem: "若 $\\begin{cases} x = 2 \\\\ y = -1 \\end{cases}$ 是方程 $ax - by = 5$ 的解，则 $4a + 2b - 3 =$ ____。",
            blanks: [
              { label: "结果 =", placeholder: "填最简数", answers: ["7"], canonicalDisplay: "7" },
            ],
            explanation:
              "把 $x = 2, y = -1$ 代入 $ax - by = 5$，注意负负得正：得 $2a - b(-1) = 5$，即 $2a + b = 5$。所求式子 $4a + 2b - 3 = 2(2a + b) - 3 = 2\\times 5 - 3 = 7$。",
          },
        ],
      },
      {
        day: 2,
        unlockDate: "2026-12-10",
        label: "第2天",
        dateLabel: "12/10",
        topic: "代入与加减消元基本功",
        questions: [
          {
            id: "d2_q1",
            type: "choice",
            tag: "代入消元加括号",
            stem: "用代入法解方程组 $\\begin{cases} y = 2x - 1 \\quad ① \\\\ 3x - 2y = 4 \\quad ② \\end{cases}$，将①代入②，去括号前正确的是（　　）",
            options: [
              { key: "A", text: "$3x - 2(2x - 1) = 4$" },
              { key: "B", text: "$3x - 4x - 1 = 4$" },
              { key: "C", text: "$3x - 4x - 2 = 4$" },
              { key: "D", text: "$3x - 2x - 1 = 4$" },
            ],
            answer: "A",
            explanation:
              "用多项式 $2x - 1$ 替换 $y$ 时，必须给它**整体加括号**，写作 $3x - 2(2x - 1) = 4$；若直接口算拆括号极易漏乘或漏变号（正确去括号后应为 $3x - 4x + 2 = 4$）。",
          },
          {
            id: "d2_q2",
            type: "choice",
            tag: "减法消元负负得正",
            stem: "用加减法解方程组 $\\begin{cases} 3x + 2y = 7 \\quad ① \\\\ 3x - 5y = -14 \\quad ② \\end{cases}$，执行 ① $-$ ② 后，结果正确的是（　　）",
            options: [
              { key: "A", text: "$-3y = -7$" },
              { key: "B", text: "$7y = -7$" },
              { key: "C", text: "$7y = 21$" },
              { key: "D", text: "$-3y = 21$" },
            ],
            answer: "C",
            explanation:
              "两式相减最怕漏掉「负负得正」：左边 $2y - (-5y) = 2y + 5y = 7y$；右边 $7 - (-14) = 7 + 14 = 21$。合起来得 $7y = 21$，故选 C。",
          },
          {
            id: "d2_q3",
            type: "choice",
            tag: "去分母防漏乘",
            stem: "解方程组时，把方程 $\\frac{x}{2} - y = 1$ 两边同乘 $2$ 去分母，正确的是（　　）",
            options: [
              { key: "A", text: "$x - y = 1$" },
              { key: "B", text: "$x - 2y = 1$" },
              { key: "C", text: "$x - y = 2$" },
              { key: "D", text: "$x - 2y = 2$" },
            ],
            answer: "D",
            explanation:
              "根据等式基本性质 2，方程两边**每一项**都要同乘 $2$：$\\frac{x}{2}\\times 2 = x$，$-y\\times 2 = -2y$，$1\\times 2 = 2$，得 $x - 2y = 2$。不含分母的 $-y$ 和常数项 $1$ 都不能漏乘。",
          },
          {
            id: "d2_q4",
            type: "choice",
            tag: "乘倍数消元选择",
            stem: "解方程组 $\\begin{cases} 2x + 3y = 10 \\quad ① \\\\ x - y = 0 \\quad ② \\end{cases}$ 时，要通过加减消去 $y$，最简便的一步变形是（　　）",
            options: [
              { key: "A", text: "②$\\times 3 + $①" },
              { key: "B", text: "②$\\times 3 - $①" },
              { key: "C", text: "①$\\times 2 + $②" },
              { key: "D", text: "②$\\times 2 + $①" },
            ],
            answer: "A",
            explanation:
              "①中 $y$ 的系数是 $+3$，②中 $y$ 的系数是 $-1$。把②两边同乘 $3$ 得 $3x - 3y = 0$，与①中 $+3y$ 互为相反数，两式**相加**即可消去 $y$，故选 A。",
          },
          {
            id: "d2_q5",
            type: "blank",
            tag: "加减消元与最简分数",
            stem: "方程组 $\\begin{cases} 2x + y = 5 \\\\ 2x - y = 1 \\end{cases}$ 的解是（分数请填最简分数）：",
            blanks: [
              { label: "x =", placeholder: "如 3/2", answers: ["3/2", "1.5"], canonicalDisplay: "\\frac{3}{2}" },
              { label: "y =", placeholder: "填最简数", answers: ["2"], canonicalDisplay: "2" },
            ],
            explanation:
              "两式相加消去 $y$：得 $4x = 6$，两边同除以 $4$ 并约分得 $x = \\frac{3}{2}$（或 $1.5$，注意 $\\frac{6}{4}$ 未化简会直接扣分）。将 $x = \\frac{3}{2}$ 代入 $2x + y = 5$，得 $3 + y = 5$，解得 $y = 2$。",
          },
          {
            id: "d2_q6",
            type: "blank",
            tag: "乘倍数加减求解",
            stem: "方程组 $\\begin{cases} 3x - 2y = 7 \\\\ x + 4y = -7 \\end{cases}$ 的解是：",
            blanks: [
              { label: "x =", placeholder: "填最简数", answers: ["1"], canonicalDisplay: "1" },
              { label: "y =", placeholder: "填最简数", answers: ["-2"], canonicalDisplay: "-2" },
            ],
            explanation:
              "把第一个方程两边同乘 $2$ 得 $6x - 4y = 14$，与第二个方程 $x + 4y = -7$ 相加消去 $y$：得 $7x = 7$，解得 $x = 1$。代入 $x + 4y = -7$ 得 $1 + 4y = -7$，$4y = -8$，解得 $y = -2$。最后口算代回原方程检验无误。",
          },
        ],
      },
      {
        day: 3,
        unlockDate: "2026-12-11",
        label: "第3天",
        dateLabel: "12/11",
        topic: "整体思想与对称系数",
        questions: [
          {
            id: "d3_q1",
            type: "choice",
            tag: "整体相加凑 x+y",
            stem: "已知方程组 $\\begin{cases} 2x + y = 7 \\\\ x + 2y = 5 \\end{cases}$，不解方程组，直接把两个方程相加，可求得 $x + y$ 的值为（　　）",
            options: [
              { key: "A", text: "$3$" },
              { key: "B", text: "$4$" },
              { key: "C", text: "$6$" },
              { key: "D", text: "$12$" },
            ],
            answer: "B",
            explanation:
              "观察 $x$ 和 $y$ 的系数都是 $2$ 和 $1$，直接两式相加得 $3x + 3y = 12$，两边同除以 $3$ 得 $x + y = 4$。不用把 $x, y$ 分别算出来。",
          },
          {
            id: "d3_q2",
            type: "choice",
            tag: "整体相减凑 x-y",
            stem: "已知方程组 $\\begin{cases} 3x + 2y = 11 \\\\ 2x + 3y = 9 \\end{cases}$，用上式减去下式，可直接得到 $x - y$ 的值为（　　）",
            options: [
              { key: "A", text: "$1$" },
              { key: "B", text: "$2$" },
              { key: "C", text: "$4$" },
              { key: "D", text: "$20$" },
            ],
            answer: "B",
            explanation:
              "上式减下式：$(3x - 2x) + (2y - 3y) = 11 - 9$，即 $x - y = 2$。遇到系数对称的方程组，要第一时间想到试一试「上加下」和「上减下」。",
          },
          {
            id: "d3_q3",
            type: "choice",
            tag: "解的和即 x+y",
            stem: "已知关于 $x, y$ 的方程组 $\\begin{cases} 4x + y = 13 \\\\ x + 4y = 7 \\end{cases}$，则该方程组的**解的和**等于（　　）",
            options: [
              { key: "A", text: "$2$" },
              { key: "B", text: "$3$" },
              { key: "C", text: "$4$" },
              { key: "D", text: "$5$" },
            ],
            answer: "C",
            explanation:
              "「方程组的解的和」说的就是 $x + y$！两式直接相加得 $5x + 5y = 20$，两边同除以 $5$，得 $x + y = 4$。",
          },
          {
            id: "d3_q4",
            type: "choice",
            tag: "含参整体加减",
            stem: "已知方程组 $\\begin{cases} 2x + 3y = k \\\\ 3x + 2y = k + 5 \\end{cases}$ 的解满足 $x + y = 3$，则 $k$ 的值为（　　）",
            options: [
              { key: "A", text: "$3$" },
              { key: "B", text: "$4$" },
              { key: "C", text: "$5$" },
              { key: "D", text: "$6$" },
            ],
            answer: "C",
            explanation:
              "两式相加得 $5x + 5y = 2k + 5$，即 $5(x + y) = 2k + 5$。把 $x + y = 3$ 整体代入，得 $15 = 2k + 5$，移项得 $2k = 10$，解得 $k = 5$。",
          },
          {
            id: "d3_q5",
            type: "blank",
            tag: "整体凑和反求参数",
            stem: "已知方程组 $\\begin{cases} x + 2y = m - 1 \\\\ 2x + y = 5 \\end{cases}$ 的解满足 $x + y = 4$，则 $m =$ ____。",
            blanks: [
              { label: "m =", placeholder: "填最简数", answers: ["8"], canonicalDisplay: "8" },
            ],
            explanation:
              "两式相加得 $3x + 3y = m + 4$，即 $3(x + y) = m + 4$。代入 $x + y = 4$，得 $12 = m + 4$，解得 $m = 8$。",
          },
          {
            id: "d3_q6",
            type: "blank",
            tag: "解互为相反数即 x+y=0",
            stem: "若方程组 $\\begin{cases} 3x + y = 1 + a \\\\ x + 3y = 3 \\end{cases}$ 的解 $x, y$ 互为相反数，则 $a =$ ____。",
            blanks: [
              { label: "a =", placeholder: "填最简数", answers: ["-4"], canonicalDisplay: "-4" },
            ],
            explanation:
              "「$x, y$ 互为相反数」等价于 $x + y = 0$。将两式相加得 $4(x + y) = 4 + a$，把 $x + y = 0$ 代入得 $0 = 4 + a$，解得 $a = -4$。",
          },
        ],
      },
      {
        day: 4,
        unlockDate: "2026-12-12",
        label: "第4天",
        dateLabel: "12/12",
        topic: "已知解反求、看错系数与一次函数衔接",
        questions: [
          {
            id: "d4_q1",
            type: "choice",
            tag: "已知解反求参数",
            stem: "已知 $\\begin{cases} x = 3 \\\\ y = -1 \\end{cases}$ 是方程组 $\\begin{cases} ax + y = 5 \\\\ 2x + by = 4 \\end{cases}$ 的解，则 $a + b$ 的值为（　　）",
            options: [
              { key: "A", text: "$2$" },
              { key: "B", text: "$3$" },
              { key: "C", text: "$4$" },
              { key: "D", text: "$5$" },
            ],
            answer: "C",
            explanation:
              "有解必代！把 $x = 3, y = -1$ 代入第一个方程得 $3a - 1 = 5$，解得 $a = 2$；代入第二个方程得 $6 - b = 4$，解得 $b = 2$。所以 $a + b = 2 + 2 = 4$。",
          },
          {
            id: "d4_q2",
            type: "choice",
            tag: "看错系数核心口诀",
            stem: "解方程组 $\\begin{cases} ax + 5y = 15 \\quad ① \\\\ 4x - by = -2 \\quad ② \\end{cases}$ 时，甲看错了方程①中的 $a$，解得 $\\begin{cases} x = -3 \\\\ y = -1 \\end{cases}$。据此把甲的解代入哪个方程，能算出哪个字母的值？（　　）",
            options: [
              { key: "A", text: "代入①算出 $a$" },
              { key: "B", text: "代入②算出 $b = 10$" },
              { key: "C", text: "代入②算出 $b = -10$" },
              { key: "D", text: "两个方程都不能代入" },
            ],
            answer: "B",
            explanation:
              "核心口诀：**看错谁，就代不含谁的另一个方程**。甲只看错了①中的 $a$，没有看错②，所以甲的解一定满足②！把 $x = -3, y = -1$ 代入②得 $4(-3) - b(-1) = -2$，即 $-12 + b = -2$，解得 $b = 10$。",
          },
          {
            id: "d4_q3",
            type: "choice",
            tag: "同解方程组通法",
            stem: "若方程组 $\\begin{cases} x + y = 4 \\\\ ax + by = 10 \\end{cases}$ 与 $\\begin{cases} 2x - y = 2 \\\\ ax - by = 2 \\end{cases}$ 有相同的解，则第一步最合理的做法是（　　）",
            options: [
              { key: "A", text: "先联立 $\\begin{cases} x + y = 4 \\\\ 2x - y = 2 \\end{cases}$ 求出 $x, y$" },
              { key: "B", text: "先把四个方程全部相加" },
              { key: "C", text: "直接消去 $a$" },
              { key: "D", text: "随便代一组数试" },
            ],
            answer: "A",
            explanation:
              "两个方程组同解，说明四个方程的解完全相同。先把**不含参数 $a, b$ 的两个方程**挑出来组成新方程组求出 $x = 2, y = 2$，再代回含参方程就能轻松算出 $a, b$。",
          },
          {
            id: "d4_q4",
            type: "choice",
            tag: "一次函数交点与方程组",
            stem: "一次函数 $y = 2x - 1$ 与 $y = -x + 5$ 的图象交点坐标是（　　）",
            options: [
              { key: "A", text: "$(1, 4)$" },
              { key: "B", text: "$(2, 3)$" },
              { key: "C", text: "$(3, 2)$" },
              { key: "D", text: "$(2, 5)$" },
            ],
            answer: "B",
            explanation:
              "两条直线的交点坐标就是对应二元一次方程组 $\\begin{cases} y = 2x - 1 \\\\ y = -x + 5 \\end{cases}$ 的解。令 $2x - 1 = -x + 5$，得 $3x = 6$，$x = 2$；代入得 $y = 3$，故交点为 $(2, 3)$。",
          },
          {
            id: "d4_q5",
            type: "blank",
            tag: "代入反求二元参数",
            stem: "已知 $\\begin{cases} x = 1 \\\\ y = 2 \\end{cases}$ 是方程组 $\\begin{cases} mx + ny = 7 \\\\ nx - my = 1 \\end{cases}$ 的解，则 $m, n$ 的值为：",
            blanks: [
              { label: "m =", placeholder: "填最简数", answers: ["1"], canonicalDisplay: "1" },
              { label: "n =", placeholder: "填最简数", answers: ["3"], canonicalDisplay: "3" },
            ],
            explanation:
              "把 $x = 1, y = 2$ 代入原方程组，得到关于 $m, n$ 的新方程组 $\\begin{cases} m + 2n = 7 \\\\ -2m + n = 1 \\end{cases}$。把第一式乘 $2$ 得 $2m + 4n = 14$，与第二式相加得 $5n = 15$，解得 $n = 3$，再代回得 $m = 1$。",
          },
          {
            id: "d4_q6",
            type: "blank",
            tag: "双人看错系数复原",
            stem: "解方程组 $\\begin{cases} ax + 2y = 7 \\\\ 3x - by = 1 \\end{cases}$ 时，甲看错了 $a$ 解得 $\\begin{cases} x = 1 \\\\ y = -1 \\end{cases}$，乙看错了 $b$ 解得 $\\begin{cases} x = 3 \\\\ y = -1 \\end{cases}$，则 $a + b =$ ____。",
            blanks: [
              { label: "a + b =", placeholder: "填最简数", answers: ["1"], canonicalDisplay: "1" },
            ],
            explanation:
              "甲看错 $a$，把甲的解 $(1, -1)$ 代入不含 $a$ 的第二个方程：$3(1) - b(-1) = 1$，得 $3 + b = 1$，$b = -2$。乙看错 $b$，把乙的解 $(3, -1)$ 代入不含 $b$ 的第一个方程：$3a + 2(-1) = 7$，得 $3a = 9$，$a = 3$。故 $a + b = 3 + (-2) = 1$。",
          },
        ],
      },
      {
        day: 5,
        unlockDate: "2026-12-13",
        label: "第5天",
        dateLabel: "12/13",
        topic: "高频基础应用题列式与单位 1 热身",
        questions: [
          {
            id: "d5_q1",
            type: "choice",
            tag: "配套问题等量关系",
            stem: "某车间生产桌子，**1 张桌面配 4 条桌腿**。若做成的桌面有 $x$ 张、桌腿有 $y$ 条，正好全部配成整套，下列等量关系正确的是（　　）",
            options: [
              { key: "A", text: "$x = 4y$" },
              { key: "B", text: "$4x = y$" },
              { key: "C", text: "$x + 4y = 0$" },
              { key: "D", text: "$\\frac{x}{4} = y$" },
            ],
            answer: "B",
            explanation:
              "配套问题口诀：**少的乘倍数 = 多的**（或者列比例 $x : y = 1 : 4$ 再交叉相乘）。因为桌腿数量是桌面的 $4$ 倍，所以要给数量少的桌面 $x$ 乘 $4$ 才能等于桌腿数 $y$，即 $4x = y$。切忌写成 $x = 4y$！",
          },
          {
            id: "d5_q2",
            type: "choice",
            tag: "增收节支与单位1",
            stem: "某厂去年总产值为 $x$ 万元、总支出为 $y$ 万元。今年总产值比去年**增长 $20\\%$**，总支出比去年**减少 $10\\%$**，则今年的总产值与总支出分别表示为（　　）",
            options: [
              { key: "A", text: "$20\\%x$ 与 $10\\%y$" },
              { key: "B", text: "$(1 + 20\\%)x$ 与 $(1 - 10\\%)y$" },
              { key: "C", text: "$\\frac{x}{20\\%}$ 与 $\\frac{y}{10\\%}$" },
              { key: "D", text: "$x + 20\\%$ 与 $y - 10\\%$" },
            ],
            answer: "B",
            explanation:
              "去年的量是单位「$1$」。增长 $20\\%$ 是在原数 $x$ 的基础上加上 $20\\%x$，即 $x + 20\\%x = (1 + 20\\%)x$；减少 $10\\%$ 是 $y - 10\\%y = (1 - 10\\%)y$。注意绝不能用除法，也不能只算增量忘了加回原数。",
          },
          {
            id: "d5_q3",
            type: "choice",
            tag: "常规购物列方程组",
            stem: "买 $3$ 支钢笔和 $2$ 个笔记本共花 $19$ 元，买 $2$ 支钢笔和 $3$ 个笔记本共花 $16$ 元。设钢笔每支 $x$ 元、笔记本每个 $y$ 元，列方程组正确的是（　　）",
            options: [
              { key: "A", text: "$\\begin{cases} 3x + 2y = 19 \\\\ 2x + 3y = 16 \\end{cases}$" },
              { key: "B", text: "$\\begin{cases} 3x + 2y = 16 \\\\ 2x + 3y = 19 \\end{cases}$" },
              { key: "C", text: "$\\begin{cases} 2x + 2y = 19 \\\\ 3x + 3y = 16 \\end{cases}$" },
              { key: "D", text: "$\\begin{cases} 3x - 2y = 19 \\\\ 2x - 3y = 16 \\end{cases}$" },
            ],
            answer: "A",
            explanation:
              "按「单价 × 数量 = 总价」分别列出两次购买的总花费：$3x + 2y = 19$ 和 $2x + 3y = 16$，对应看清哪一组对 $19$ 元、哪一组对 $16$ 元即可。",
          },
          {
            id: "d5_q4",
            type: "choice",
            tag: "两位数数字表示",
            stem: "一个两位数，十位数字是 $x$，个位数字是 $y$。把十位与个位数字对调后得到的新两位数比原数大 $27$，据此可列方程为（　　）",
            options: [
              { key: "A", text: "$(10x + y) - (10y + x) = 27$" },
              { key: "B", text: "$(10y + x) - (10x + y) = 27$" },
              { key: "C", text: "$(y + x) - (x + y) = 27$" },
              { key: "D", text: "$10y + x = 27$" },
            ],
            answer: "B",
            explanation:
              "十位数字 $x$ 表示 $10x$，所以原两位数是 $10x + y$，对调后的新两位数是 $10y + x$。「新数比原数大 $27$」即新数减原数等于 $27$：$(10y + x) - (10x + y) = 27$。",
          },
          {
            id: "d5_q5",
            type: "blank",
            tag: "配套人数分配求解",
            stem: "车间有 $28$ 名工人，每人每天可生产 $12$ 个螺栓或 $18$ 个螺母，$1$ 个螺栓配 $2$ 个螺母。为使每天生产的螺栓和螺母刚好配套，应安排 ____ 人生产螺栓。",
            blanks: [
              { label: "人数 =", placeholder: "填整数", answers: ["12"], canonicalDisplay: "12" },
            ],
            explanation:
              "设安排 $x$ 人生产螺栓，$y$ 人生产螺母，则 $x + y = 28$。每天产螺栓 $12x$ 个、螺母 $18y$ 个；因为 $1$ 螺栓配 $2$ 螺母，所以螺母数是螺栓数的 $2$ 倍：$2 \\times 12x = 18y$，化简得 $4x = 3y$。把 $y = 28 - x$ 代入得 $4x = 3(28 - x)$，$7x = 84$，解得 $x = 12$。",
          },
          {
            id: "d5_q6",
            type: "blank",
            tag: "不定方程正整数解",
            stem: "二元一次方程 $2x + 3y = 16$ 的正整数解共有 ____ 组。",
            blanks: [
              { label: "共有 =", placeholder: "填整数", answers: ["2"], canonicalDisplay: "2" },
            ],
            explanation:
              "把系数小的 $x$ 用 $y$ 表示：$x = \\frac{16 - 3y}{2} = 8 - \\frac{3}{2}y$。要使 $x, y$ 都是正整数，$y$ 必须是正偶数且 $3y < 16$（即 $y \\le 5$）：当 $y = 2$ 时 $x = 5$；当 $y = 4$ 时 $x = 2$。共有 $2$ 组正整数解。",
          },
        ],
      },
    ],
  },
};

export const DEFAULT_DAILY_PACK_ID = "g8-eq-w1";

export function getDailyPack(packId) {
  return DAILY_PACKS[packId] || DAILY_PACKS[DEFAULT_DAILY_PACK_ID];
}

// 北京时间 YYYY-MM-DD
export function getBeijingDateStr(nowMs = Date.now()) {
  const bj = new Date(nowMs + 8 * 3600 * 1000);
  return bj.toISOString().slice(0, 10);
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function hasSquareFactor(n) {
  if (!Number.isInteger(n) || n <= 1) return n === 0 || n === 1;
  for (let i = 2; i * i <= n; i++) {
    if (n % (i * i) === 0) return true;
  }
  return false;
}

// 统一符号与全角清理（不替学生做数学化简，只清理输入法差异）
export function normalizeMathInput(raw) {
  if (raw === null || raw === undefined) return "";
  let s = String(raw).trim();
  // 全角 ASCII 转半角
  s = s.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  s = s.replace(/\u3000/g, "");
  s = s.replace(/\s+/g, "");
  // 常见减号/除号/小数点统一
  s = s.replace(/[−–—]/g, "-").replace(/÷/g, "/").replace(/。/g, ".");
  // 去掉孤立的前导正号（如 +3 -> 3），保留 ±
  if (s.startsWith("+") && !s.startsWith("+-")) {
    s = s.slice(1);
  }
  if (s.startsWith("+-") || s.startsWith("-+")) {
    s = "±" + s.slice(2);
  }
  return s;
}

// 严格最简填空判分：任何未化简分数、未化简根式、分母未有理化、末尾多余 .0 一律直接判错！
export function gradeBlankAnswer(rawInput, blankSpec) {
  const norm = normalizeMathInput(rawInput);
  if (!norm) {
    return { correct: false, normalized: "", reason: "未作答" };
  }

  // 1. 分母含根号（未有理化）直接判错
  if (/\/[^/]*√/.test(norm)) {
    return { correct: false, normalized: norm, reason: "分母未有理化（考试直接扣分）" };
  }

  // 2. 分数形式未化简检测
  if (norm.includes("/")) {
    const fracMatch = norm.match(/^([+-]?)(\d+(?:\.\d+)?)\/([+-]?)(\d+(?:\.\d+)?)$/);
    if (fracMatch) {
      const [, signNum, numStr, signDen, denStr] = fracMatch;
      if (numStr.includes(".") || denStr.includes(".")) {
        return { correct: false, normalized: norm, reason: "分子分母含小数未化简（考试直接扣分）" };
      }
      if (signDen === "-") {
        return { correct: false, normalized: norm, reason: "分数负号未化简（考试直接扣分）" };
      }
      const num = parseInt(numStr, 10);
      const den = parseInt(denStr, 10);
      if (den === 0) {
        return { correct: false, normalized: norm, reason: "分母不能为 0" };
      }
      if (num === 0 || den === 1) {
        return { correct: false, normalized: norm, reason: "未化到最简整数（考试直接扣分）" };
      }
      if (gcd(num, den) > 1) {
        return { correct: false, normalized: norm, reason: "分数未约到最简（考试直接扣分）" };
      }
      // 去掉多余前导零如 03/2
      if ((numStr.length > 1 && numStr.startsWith("0")) || (denStr.length > 1 && denStr.startsWith("0"))) {
        return { correct: false, normalized: norm, reason: "数字格式不规范" };
      }
      const canonicalFrac = (signNum === "-" ? "-" : "") + num + "/" + den;
      const accepted = (blankSpec.answers || []).map((a) => normalizeMathInput(a));
      return {
        correct: accepted.includes(canonicalFrac),
        normalized: canonicalFrac,
        reason: accepted.includes(canonicalFrac) ? "" : "数值有误",
      };
    }
  }

  // 3. 小数末尾多余 0 检测（如 2.0、1.50）
  if (/^-?\d+\.\d*0$/.test(norm)) {
    return { correct: false, normalized: norm, reason: "未去掉小数末尾多余的 0（考试直接扣分）" };
  }

  // 4. 根式未化简检测（如 √4、√12、2√8、√(12)）
  if (norm.includes("√")) {
    const radRegex = /√(?:\((\d+)\)|(\d+))/g;
    let m;
    while ((m = radRegex.exec(norm)) !== null) {
      const radicand = parseInt(m[1] || m[2], 10);
      if (radicand === 0 || radicand === 1 || hasSquareFactor(radicand)) {
        return { correct: false, normalized: norm, reason: "二次根式未化到最简（考试直接扣分）" };
      }
    }
    // 归一化 √(3) -> √3 以便匹配标准答案
    const cleanRad = norm.replace(/√\((\d+)\)/g, "√$1").replace(/^\s*1√/, "√").replace(/^-1√/, "-√");
    const accepted = (blankSpec.answers || []).map((a) =>
      normalizeMathInput(a).replace(/√\((\d+)\)/g, "√$1")
    );
    return {
      correct: accepted.includes(cleanRad),
      normalized: cleanRad,
      reason: accepted.includes(cleanRad) ? "" : "结果有误",
    };
  }

  // 5. 常规整数/有限小数/±数匹配
  if (norm === "-0") {
    return { correct: false, normalized: norm, reason: "应写为 0" };
  }
  const accepted = (blankSpec.answers || []).map((a) => normalizeMathInput(a));
  const ok = accepted.includes(norm);
  return {
    correct: ok,
    normalized: norm,
    reason: ok ? "" : "结果有误",
  };
}

// 返回给学生端的脱敏题面（不含答案与解析）
export function sanitizeDayForStudent(dayObj) {
  return {
    day: dayObj.day,
    unlockDate: dayObj.unlockDate,
    label: dayObj.label,
    dateLabel: dayObj.dateLabel,
    topic: dayObj.topic,
    questions: dayObj.questions.map((q) => ({
      id: q.id,
      type: q.type,
      tag: q.tag,
      stem: q.stem,
      options: q.type === "choice" ? q.options : undefined,
      blanks:
        q.type === "blank"
          ? q.blanks.map((b) => ({ label: b.label, placeholder: b.placeholder || "填最简数" }))
          : undefined,
    })),
  };
}

// 整套判分（返回每题对错、标答与解析）
export function gradeDaySubmission(dayObj, studentAnswers = {}) {
  const details = dayObj.questions.map((q) => {
    const raw = studentAnswers ? studentAnswers[q.id] : undefined;
    if (q.type === "choice") {
      const picked = String(raw || "").trim().toUpperCase();
      const correct = picked === q.answer;
      return {
        id: q.id,
        type: "choice",
        tag: q.tag,
        stem: q.stem,
        options: q.options,
        userAnswer: picked,
        correctAnswer: q.answer,
        correct,
        reason: correct ? "" : picked ? "选项有误" : "未作答",
        explanation: q.explanation,
      };
    }

    // 填空题（支持单空或多空）
    const arr = Array.isArray(raw) ? raw : [raw ?? ""];
    const blankResults = q.blanks.map((b, idx) => {
      const r = gradeBlankAnswer(arr[idx] ?? "", b);
      return {
        label: b.label,
        userInput: String(arr[idx] ?? "").trim(),
        correct: r.correct,
        reason: r.reason,
        canonicalDisplay: b.canonicalDisplay,
      };
    });
    const allOk = blankResults.every((br) => br.correct);
    const firstErr = blankResults.find((br) => !br.correct);
    return {
      id: q.id,
      type: "blank",
      tag: q.tag,
      stem: q.stem,
      blanks: blankResults,
      userAnswer: blankResults.map((br) => `${br.label} ${br.userInput || "(空)"}`).join("，"),
      correctAnswer: q.blanks.map((b) => `${b.label} $${b.canonicalDisplay}$`).join("，"),
      correct: allOk,
      reason: allOk ? "" : firstErr?.reason || "结果有误",
      explanation: q.explanation,
    };
  });

  const correctCount = details.filter((d) => d.correct).length;
  const totalCount = details.length;
  return {
    correctCount,
    wrongCount: totalCount - correctCount,
    totalCount,
    details,
  };
}
