import React, { Component } from 'react';

import { Modal, Checkbox, Button } from 'antd';

import { HiOutlineExternalLink, HiOutlineMail } from 'react-icons/hi';

import { getOsmUrl } from './utils/utils.js';

class EditModal extends Component {
  render() {
    return (
      <Modal
        title="Editar mapa"
        open={this.props.open}
        onCancel={this.props.onClose}
        cancelText="Cancelar"
        footer={
          <div className="text-white flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <Checkbox onChange={this.props.onCheckboxChange}>Não mostrar de novo</Checkbox>
            <div className="flex gap-2 ml-auto">
              <Button type="default" onClick={this.props.onClose}>
                Cancelar
              </Button>
              <Button type="primary">
                <a
                  target="_blank"
                  rel="noopener noreferrer"
                  href={
                    this.props.osmUrl || getOsmUrl(this.props.lat, this.props.lng, this.props.z)
                  }
                >
                  Editar no OSM
                  <HiOutlineExternalLink className="ml-1" />
                </a>
              </Button>
            </div>
          </div>
        }
        centered={true}
        maskClosable={true}
      >
        <div className="text-white">
          <img src="/osm.svg" alt="OpenStreetMap" className="h-24 w-24 mb-4" />
          <p>
            Você vai ser levado ao OpenStreetMap (OSM), o banco de dados aberto de mapas que
            alimenta o CicloMapa.{' '}
            {this.props.osmUrl
              ? 'A página deste local abre no OSM, e suas mudanças'
              : 'O editor abre na área que você está vendo, e suas mudanças'}{' '}
            aparecem aqui na próxima atualização dos dados.
          </p>

          <p className="mb-6 mt-3">
            A interface de edição pode parecer estranha na primeira vez, então preparamos{' '}
            <a
              className="underline"
              href="https://www.uniaodeciclistas.org.br/atuacao/ciclomapa/"
              title="CicloMapa | UCB - União de Ciclistas do Brasil"
              target="_blank"
              rel="noopener noreferrer"
            >
              <HiOutlineExternalLink className="inline-block align-middle mr-1" aria-hidden />
              alguns vídeos
            </a>
            . Qualquer dúvida{' '}
            <a className="underline" href="mailto:contato@ciclomapa.org.br">
              <HiOutlineMail className="inline-block align-middle mr-1" aria-hidden />
              fale com a gente
            </a>
            .
          </p>
        </div>
      </Modal>
    );
  }
}

export default EditModal;
