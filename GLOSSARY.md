# Trading Journal

个人证券交易记录与复盘的统一领域语言。英文用于产品界面，中文用于解释。

## Language

**Execution（成交）**：
券商实际记录的一次证券买入或卖出，具有独立方向、数量、价格和交易日期。
_Avoid_: 用 Trade 同时指成交和完整持仓过程

**Opening Position（期初持仓）**：
观察记录起点已经存在的证券数量，其原始买入事实可能不可取得。
_Avoid_: 把估算起点叫真实买入

**Cost Lot（成本批次）**：
一次买入或一项**Opening Position**对应的证券数量和取得成本，可被分批消耗。
_Avoid_: 把全历史买入均价称剩余成本

**FIFO Match（先进先出配对）**：
一条卖出**Execution**与最早可用**Cost Lot**之间的数量及成本对应关系。
_Avoid_: 移动加权平均配对

**Sale Result（卖出结果）**：
一条卖出**Execution**对应的净收入、**FIFO Match**成本、已实现盈亏及成本收益率。
_Avoid_: 把一个成本配对片段当一笔独立卖出

**Position（持仓）**：
某时点仍持有的证券数量及其剩余**Cost Lot**。
_Avoid_: 已经清仓的历史交易

**Position Cycle（持仓周期）**：
单一证券从无持仓到再次归零的持有过程；已有**Opening Position**的周期可缺少实际起点。
_Avoid_: 用持仓周期代替每条**Sale Result**的统计样本

**Relative Cost Return（相对成本收益率）**：
对应盈亏与匹配或剩余成本的比例。
_Avoid_: 账户收益率、年化回报、直接相加的累计回报

**Estimated Opening Cost（估算期初成本）**：
缺少原始买价时，以最早月结单市价给**Opening Position**建立的代理成本。
_Avoid_: 已核实的真实历史买价

**Valuation（估值）**：
特定日期的**Position**数量与明确价格来源对应的市值。
_Avoid_: 把剩余成本称当前市值

**Statement Snapshot（月结快照）**：
月结单按其报告口径给出的数量、价格和市值事实。
_Avoid_: 最新行情估值

**Account Snapshot（账户快照）**：
指定日期的现金与投资组成记录。
_Avoid_: 从交易盈亏推算的银行余额

**Order Assumption（顺序假设）**：
同日成交缺少准确时间时，为成本配对采用且明确注明的排列顺序。
_Avoid_: 已核实的真实成交先后

**Review（复盘记录）**：
使用者关联到**Execution**的策略、理由、笔记和截图。
_Avoid_: 由历史盈亏自动确定的动机或人格
