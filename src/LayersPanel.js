import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { Popover, Button, Flex, Typography } from 'antd';

import { HiEye as IconVisible, HiEyeOff as IconHidden } from 'react-icons/hi';

import InfrastructureBadge from './components/InfrastructureBadge';
import { adjustColorBrightness, getLayerLegendImageSrc } from './utils/utils.js';
import { MAP_COLORS } from './config/design-tokens.js';
import { IconSignal1, IconSignal2, IconSignal3 } from './components/ProtectionSignalIcons';

import './LayersPanel.css';

import { IS_MOBILE } from './config/constants.js';

import commentIcon from './img/icons/poi-comment-flat.png';
import bikeparkingIcon from './img/icons/poi-bikeparking@2x.png';
import bikeshopIcon from './img/icons/poi-bikeshop@2x.png';
import bikerentalIcon from './img/icons/poi-bikerental@2x.png';

const { Text } = Typography;

const getInfrastructureFromLayerName = (layerName) => {
  const name = layerName.toLowerCase();
  if (name.includes('ciclovia')) return 'ciclovia';
  if (name.includes('calçada')) return 'calçada';
  if (name.includes('ciclofaixa')) return 'ciclofaixa';
  if (name.includes('ciclorrota')) return 'ciclorrota';
  return null;
};

const iconsMap = {
  'poi-comment': commentIcon,
  'poi-bikeparking': bikeparkingIcon,
  'poi-bikeshop': bikeshopIcon,
  'poi-rental': bikerentalIcon,
};

const VIAS_CICLAVEIS_LAYER_NAMES = new Set([
  'Ciclovia',
  'Calçada compartilhada',
  'Ciclofaixa',
  'Ciclorrota',
]);

/** @returns {string | null} LayersLegendModal section id */
const getLegendSectionForLayer = (layer) => {
  if (layer.type === 'poi') return 'pontos-section';
  if (layer.type === 'way' && VIAS_CICLAVEIS_LAYER_NAMES.has(layer.name)) {
    return 'vias-ciclaveis-section';
  }
  return null;
};

class LayersPanel extends Component {
  constructor(props) {
    super(props);

    this.toggleMobileCollapse = this.toggleMobileCollapse.bind(this);

    this.state = {
      hover: false,
      // A narrow embed still shows the legend. There is no button to open it again.
      collapsed: IS_MOBILE && !props.embedMode,
    };
  }

  onChange(id, newVal) {
    this.props.onLayersChange(id, newVal);
  }

  toggleMobileCollapse() {
    this.setState({
      collapsed: !this.state.collapsed,
    });
  }

  openLegend(sectionId = null) {
    const { openLayersLegendModal } = this.props;
    if (openLayersLegendModal) {
      openLayersLegendModal(sectionId);
    }
  }

  renderPopoverContent(layer) {
    const { embedMode, openLayersLegendModal, isDarkMode } = this.props;
    const sectionId = getLegendSectionForLayer(layer);

    return (
      <div className="flex flex-col gap-3 max-w-full box-border">
        <div
          className="rounded-lg overflow-hidden"
          style={{ background: 'var(--ant-color-fill-tertiary)' }}
        >
          <img
            className="block w-full h-auto"
            alt=""
            src={getLayerLegendImageSrc(layer.name)}
            loading="eager"
            decoding="async"
          />
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <Flex align="center" gap="small" wrap="wrap">
            <span className="text-lg font-semibold leading-snug">
              {layer.displayName || layer.name}
            </span>
            {layer.protectionLevel && layer.style && (
              <InfrastructureBadge
                infrastructure={getInfrastructureFromLayerName(layer.name)}
                isDarkMode={isDarkMode}
              >
                {layer.protectionLevel === 'Alta' && <IconSignal3 />}
                {layer.protectionLevel === 'Média' && <IconSignal2 />}
                {layer.protectionLevel === 'Baixa' && <IconSignal1 />}
                {layer.protectionLevel} proteção
              </InfrastructureBadge>
            )}
          </Flex>

          <Text className=" leading-normal !mb-0">{layer.description}</Text>
        </div>

        {!embedMode && openLayersLegendModal && sectionId && (
          <Button
            data-testid="layers-panel-popover-full-legend"
            onClick={(e) => {
              e.stopPropagation();
              this.openLegend(sectionId);
            }}
          >
            Leia mais
          </Button>
        )}
      </div>
    );
  }

  render() {
    const { layers, embedMode, isDarkMode } = this.props;

    if (!layers) {
      return null;
    }

    const visibleLayers = layers
      .filter((l) => (embedMode ? l.isActive : true))
      .filter((l) => l.isAvailable !== false);
    // layers.json lists POIs first. The embed legend reads better with lanes on top.
    const orderedLayers = embedMode
      ? [
          ...visibleLayers.filter((l) => l.type !== 'poi'),
          ...visibleLayers.filter((l) => l.type === 'poi'),
        ]
      : visibleLayers;

    return (
      <>
        <div
          id="layersPanel"
          className={`
                        fixed text-white rounded-xl
                        ${embedMode ? 'left-2 top-3 p-0' : 'p-2'}
                        ${IS_MOBILE && !embedMode && 'bg-black rounded-xl border border-white border-opacity-20 shadow-lg divide-y divide-white divide-opacity-10'}
                        ${IS_MOBILE && !embedMode && this.state.collapsed ? 'hidden ' : ''}
                        ${embedMode ? 'pointer-events-none ' : 'cursor-pointer '}
                    `}
          style={{
            // Normal map keeps the old inline inset. Embed sits in the top-left, with the topbar gap.
            ...(embedMode
              ? {}
              : {
                  bottom: IS_MOBILE ? 100 : 16,
                  left: 8,
                }),
            zIndex: IS_MOBILE ? 1000 : 1,
          }}
          onMouseEnter={() => this.setState({ hover: true })}
          onMouseLeave={() => this.setState({ hover: false })}
        >
          {orderedLayers.map((l) => (
            <Popover
              placement="left"
              key={l.name}
              destroyOnHidden={IS_MOBILE}
              styles={{
                container: { maxHeight: 'min(85vh, 560px)', overflow: 'auto' },
                content: { maxWidth: 'min(360px, calc(100vw - 24px))' },
              }}
              content={this.renderPopoverContent(l)}
            >
              <div
                className={`flex rounded-md items-center justify-between hover:bg-black hover:bg-opacity-70 ${embedMode ? 'py-0.5' : 'py-1 px-2'}`}
                onClick={this.onChange.bind(this, l.id, !l.isActive)}
                style={{ opacity: l.isActive ? 1 : 0.5 }}
              >
                <div className="layer-panel-name flex items-center">
                  <span
                    className={`${embedMode ? 'w-3 mr-1' : 'w-6 mr-2'} inline-block flex justify-center items-center`}
                  >
                    {l.type === 'way' ? (
                      <span
                        className="w-full"
                        style={{
                          height: 4,
                          background:
                            l.style.lineStyle === 'solid'
                              ? l.style.lineColor
                              : `repeating-linear-gradient(90deg, ${l.style.lineColor}, ${l.style.lineColor} 3px, transparent 3px, transparent 6px)`,
                          borderColor: l.style.borderColor,
                          borderStyle: l.style.borderStyle,
                          borderWidth: l.style.borderWidth ? 1 : 0,
                          borderRadius: '2px',
                          borderLeft: 'none',
                          borderRight: 'none',
                        }}
                      ></span>
                    ) : embedMode ? (
                      <span
                        aria-hidden
                        className="inline-block rounded-full"
                        style={{
                          width: 8,
                          height: 8,
                          background: adjustColorBrightness(l.style.textColor, 0.2),
                          border: `1px solid ${
                            isDarkMode ? MAP_COLORS.DARK.STROKE : MAP_COLORS.LIGHT.STROKE
                          }`,
                        }}
                      />
                    ) : (
                      <img
                        className="h-4"
                        style={{ borderRadius: '4px' }}
                        src={iconsMap[l.icon]}
                        alt=""
                      />
                    )}
                  </span>

                  <span className={embedMode ? 'text-xs font-normal' : 'font-semibold'}>
                    {l.displayName || l.name}
                  </span>
                </div>

                <div className="flex items-center">
                  <div
                    className={`ml-2 transition-opacity duration-300 ${this.state.hover || (IS_MOBILE && !embedMode) ? 'opacity-100' : 'opacity-0'}`}
                  >
                    {l.isActive ? <IconVisible /> : <IconHidden />}
                  </div>
                </div>
              </div>
            </Popover>
          ))}
        </div>
      </>
    );
  }
}

LayersPanel.propTypes = {
  layers: PropTypes.array,
  lengths: PropTypes.object,
  onLayersChange: PropTypes.func.isRequired,
  embedMode: PropTypes.bool,
  isDarkMode: PropTypes.bool,
  openLayersLegendModal: PropTypes.func,
};

export default LayersPanel;
