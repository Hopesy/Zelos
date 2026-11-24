<script setup lang="ts">
defineProps<{ scene: string }>();
</script>

<template>
  <span class="scene-artwork" aria-hidden="true">
    <svg viewBox="0 0 340 132" fill="none" class="scene-artwork-svg">
      <path class="art-grid" d="M28 36H312M28 96H312M74 10V122M266 10V122" />
      <g v-if="scene === 'drawings'" class="art-main">
        <rect class="art-paper" x="58" y="16" width="220" height="108" rx="6" />
        <path class="art-line" d="M73 30H259M73 112H259M204 97H264V118H204Z" />
        <rect class="art-soft" x="146" y="40" width="48" height="55" rx="3" />
        <path class="art-accent-stroke" d="M153 40V95M187 40V95M153 50H187M153 62H187M153 74H187M153 86H187" />
        <path class="art-line" d="M95 50H153M95 62H153M112 74H153M112 86H153M187 50H242M187 62H242M187 74H228M187 86H228" />
        <path class="art-accent-stroke" d="M135 35H126V45M203 35H212V45M126 91V101H135M212 91V101H203" />
        <path class="art-code art-line" d="M80 35H112M212 105H237M245 105H256M212 112H225" />
      </g>
      <g v-else-if="scene === 'development'" class="art-main">
        <rect class="art-paper" x="61" y="17" width="218" height="105" rx="9" />
        <path class="art-line" d="M61 39H279M88 39V122" />
        <circle class="art-muted" cx="73" cy="28" r="2" />
        <circle class="art-muted" cx="81" cy="28" r="2" />
        <circle class="art-accent" cx="89" cy="28" r="2" />
        <path
          class="art-code art-accent-stroke"
          d="M103 55H128M112 70H135M123 85H149M112 100H122"
        />
        <path
          class="art-code art-line"
          d="M138 55H188M145 70H224M159 85H206M132 100H167"
        />
        <path class="art-gutter" d="M74 55H77M74 70H77M74 85H77M74 100H77" />
      </g>
      <g v-else-if="scene === 'product'" class="art-main">
        <rect class="art-paper" x="52" y="22" width="199" height="103" rx="9" />
        <path class="art-line" d="M52 41H251M86 41V125" />
        <rect class="art-accent" x="64" y="30" width="15" height="3" rx="1.5" />
        <path class="art-code art-line" d="M63 54H75M63 66H75M63 78H71" />
        <rect class="art-soft" x="97" y="51" width="136" height="28" rx="4" />
        <path class="art-code art-accent-stroke" d="M108 61H155M108 69H136" />
        <rect class="art-soft" x="97" y="88" width="62" height="27" rx="4" />
        <rect class="art-soft" x="169" y="88" width="64" height="27" rx="4" />
        <rect class="art-paper" x="242" y="40" width="47" height="84" rx="8" />
        <path class="art-line" d="M259 47H272M260 117H271" />
        <rect class="art-soft" x="249" y="55" width="33" height="29" rx="3" />
        <path class="art-code art-line" d="M251 92H279M251 101H271" />
        <path
          class="art-pointer"
          d="M197 77L199 98L205 92L211 102L216 99L210 89L219 88Z"
        />
      </g>
      <g v-else-if="scene === 'analysis'" class="art-main">
        <rect class="art-paper" x="60" y="17" width="220" height="107" rx="9" />
        <path class="art-code art-line" d="M75 30H115M234 30H264" />
        <path class="art-grid" d="M76 53H264M76 77H264M76 102H264" />
        <path
          class="art-bars"
          d="M91 102V88M121 102V71M151 102V79M181 102V60M211 102V65M241 102V43"
        />
        <path class="art-chart" d="M87 77L118 64L149 71L180 47L211 53L245 30" />
        <circle class="art-chart-point" cx="180" cy="47" r="3.5" />
        <circle class="art-chart-point" cx="245" cy="30" r="3.5" />
        <path
          class="art-gutter"
          d="M86 113H96M116 113H126M146 113H156M176 113H186M206 113H216M236 113H246"
        />
      </g>
      <g v-else-if="scene === 'writing'" class="art-main">
        <rect
          class="art-soft"
          x="100"
          y="26"
          width="148"
          height="116"
          rx="7"
          transform="rotate(7 174 84)"
        />
        <rect
          class="art-paper"
          x="91"
          y="17"
          width="148"
          height="119"
          rx="7"
          transform="rotate(-5 165 76)"
        />
        <g transform="rotate(-5 165 76)">
          <text class="art-letter" x="108" y="53">Aa</text>
          <path
            class="art-code art-line"
            d="M157 39H216M157 48H198M110 67H216M110 78H205M110 100H211M110 111H186"
          />
          <rect
            class="art-highlight"
            x="107"
            y="84"
            width="91"
            height="10"
            rx="2"
          />
          <path class="art-code art-accent-stroke" d="M110 89H194" />
        </g>
        <g transform="rotate(17 250 82)">
          <rect
            class="art-accent"
            x="247"
            y="49"
            width="7"
            height="57"
            rx="2"
          />
          <path class="art-accent" d="M247 109H254L250.5 117Z" />
        </g>
      </g>
      <g v-else-if="scene === 'research'" class="art-main">
        <path class="art-connector" d="M102 50H158V78H232M99 99H143V78" />
        <rect class="art-paper" x="49" y="28" width="62" height="43" rx="6" />
        <rect class="art-paper" x="59" y="84" width="51" height="34" rx="6" />
        <path
          class="art-code art-line"
          d="M61 42H94M61 52H85M70 95H97M70 104H87"
        />
        <rect
          class="art-paper"
          x="173"
          y="21"
          width="109"
          height="101"
          rx="8"
        />
        <path
          class="art-code art-line"
          d="M188 37H247M188 50H264M188 91H242M188 103H258"
        />
        <rect
          class="art-highlight"
          x="185"
          y="59"
          width="72"
          height="19"
          rx="3"
        />
        <path class="art-code art-accent-stroke" d="M191 68H248" />
        <circle class="art-lens" cx="147" cy="76" r="21" />
        <path class="art-lens-handle" d="M132 92L119 107" />
        <path class="art-code art-accent-stroke" d="M137 70H155M137 79H150" />
      </g>
      <g v-else class="art-main">
        <rect class="art-paper" x="50" y="22" width="128" height="100" rx="8" />
        <path class="art-line" d="M50 46H178" />
        <path class="art-code art-accent-stroke" d="M66 34H104" />
        <path
          class="art-calendar"
          d="M65 59H73M91 59H99M117 59H125M143 59H151M65 78H73M91 78H99M117 78H125M143 78H151M65 97H73M91 97H99M117 97H125M143 97H151"
        />
        <rect
          class="art-highlight"
          x="108"
          y="69"
          width="24"
          height="19"
          rx="4"
        />
        <path class="art-check" d="M114 78L118 82L126 74" />
        <rect class="art-paper" x="191" y="15" width="96" height="109" rx="8" />
        <path
          class="art-code art-line"
          d="M206 31H252M220 53H270M220 76H261M220 99H268"
        />
        <rect class="art-soft" x="203" y="47" width="10" height="10" rx="2" />
        <rect class="art-soft" x="203" y="70" width="10" height="10" rx="2" />
        <rect class="art-soft" x="203" y="93" width="10" height="10" rx="2" />
        <path
          class="art-check"
          d="M205 52L208 55L213 48M205 75L208 78L213 71"
        />
      </g>
    </svg>
  </span>
</template>

<style scoped>
.scene-artwork {
  display: block;
  --art-ink: color-mix(in srgb, var(--scene-accent) 82%, var(--wb-text));
  --art-rule: color-mix(in srgb, var(--scene-accent) 18%, var(--wb-line));
  height: 128px;
  width: 100%;
  overflow: hidden;
  background: var(--wb-panel);
  border-bottom: 1px solid var(--wb-line);
}
:global(.dark) .scene-artwork {
  --scene-accent: #b4bac7;
  --art-ink: #d4d8e2;
  --art-rule: rgba(255, 255, 255, 0.12);
}
.scene-artwork-svg {
  display: block;
  height: 100%;
  width: 100%;
}
.art-main {
  transform-origin: 50% 70%;
  transition: transform 240ms ease;
}
:global(.expert-scene-card:hover) .art-main {
  transform: translateY(-2px);
}
.art-paper {
  fill: var(--wb-canvas);
  stroke: var(--art-rule);
}
.art-grid {
  stroke: var(--art-rule);
  opacity: 0.45;
  stroke-dasharray: 2 5;
}
.art-line {
  stroke: var(--art-rule);
  stroke-linecap: round;
}
.art-code {
  stroke-width: 3;
  stroke-linecap: round;
}
.art-gutter {
  stroke: var(--art-rule);
  stroke-width: 2;
  stroke-linecap: round;
}
.art-accent {
  fill: var(--art-ink);
}
.art-accent-stroke {
  stroke: var(--art-ink);
  opacity: 0.75;
}
.art-muted {
  fill: var(--art-rule);
}
.art-soft {
  fill: color-mix(in srgb, var(--scene-accent) 10%, var(--wb-canvas));
}
.art-highlight {
  fill: color-mix(in srgb, var(--scene-accent) 20%, var(--wb-canvas));
}
.art-pointer {
  fill: var(--wb-canvas);
  stroke: var(--art-ink);
  stroke-width: 1.4;
  stroke-linejoin: round;
}
.art-bars {
  stroke: var(--scene-accent);
  stroke-width: 16;
  opacity: 0.19;
}
.art-chart {
  stroke: var(--art-ink);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.art-chart-point {
  fill: var(--wb-canvas);
  stroke: var(--art-ink);
  stroke-width: 2;
}
.art-letter {
  fill: var(--art-ink);
  font:
    32px Georgia,
    serif;
  letter-spacing: -2px;
}
.art-connector {
  stroke: var(--scene-accent);
  stroke-width: 1.5;
  opacity: 0.5;
  stroke-dasharray: 3 4;
}
.art-lens {
  fill: var(--wb-canvas);
  stroke: var(--art-ink);
  stroke-width: 2.5;
}
.art-lens-handle {
  stroke: var(--art-ink);
  stroke-width: 5;
  stroke-linecap: round;
}
.art-calendar {
  stroke: var(--art-rule);
  stroke-width: 5;
  stroke-linecap: round;
}
.art-check {
  stroke: var(--art-ink);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
@media (prefers-reduced-motion: reduce) {
  .art-main {
    transition: none;
  }
  :global(.expert-scene-card:hover) .art-main {
    transform: none;
  }
}
</style>
